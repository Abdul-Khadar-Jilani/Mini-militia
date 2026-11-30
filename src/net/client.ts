import { DT, PROTOCOL_VERSION, TICK_RATE } from '../sim/constants.ts';
import { type GameMap, getMap } from '../sim/maps.ts';
import { type MoveState, copyMove, stepMovement } from '../sim/physics.ts';
import {
  type GameEvent, type MatchSettings, type PlayerInput, type RosterEntry, type SnapMe, type Snapshot,
  IN_DOWN, IN_JET, SF_ALIVE,
} from '../sim/types.ts';
import type { Link } from './transport.ts';

export interface ViewPlayer {
  id: number; x: number; y: number; aim: number; flags: number; hp: number; w: number; vx: number;
}
export interface ViewProj { id: number; type: number; x: number; y: number; rot: number }

export type ClientState = 'connecting' | 'lobby' | 'playing' | 'closed';

/**
 * Client side of the protocol: buffers snapshots for interpolation, predicts the local
 * player's movement, and replays host events in sync with the interpolated view.
 */
export class ClientSession {
  link: Link;
  state: ClientState = 'connecting';
  pid = 0;
  settings: MatchSettings | null = null;
  map: GameMap | null = null;
  lobbyPlayers: { id: number; name: string; color: number; host: boolean }[] = [];
  roster = new Map<number, RosterEntry>();
  me: SnapMe | null = null;
  latest: Snapshot | null = null;
  error = '';
  ping = 0;

  private snaps: Snapshot[] = [];
  renderTick = 0;
  private interpDelay: number;
  private events: GameEvent[] = [];
  private seq = 0;
  private pending: PlayerInput[] = [];
  private pred: MoveState | null = null;
  private prevPred: MoveState | null = null;
  private offX = 0;
  private offY = 0;
  private acc = 0;
  private pingTimer = 0;
  private lastSnapAt = 0;

  onstate: ((s: ClientState) => void) | null = null;
  onevent: ((e: GameEvent, own: boolean) => void) | null = null;
  onlobby: (() => void) | null = null;

  constructor(link: Link, hello: { cid: string; name: string; color: number; pw?: string; skin?: number }) {
    this.link = link;
    this.interpDelay = link.kind === 'loop' ? 1.2 : 3;
    link.onmessage = (m) => this.onMessage(m);
    link.onclose = () => {
      if (this.state !== 'closed') {
        if (!this.error) this.error = 'Connection to host lost.';
        this.setState('closed');
      }
    };
    link.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, ...hello }), true);
  }

  private setState(s: ClientState) {
    this.state = s;
    this.onstate?.(s);
  }

  private onMessage(raw: string) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    switch (msg.t) {
      case 's': this.onSnapshot(msg as Snapshot); break;
      case 'e': for (const e of msg.l as GameEvent[]) this.events.push(e); break;
      case 'roster':
        this.roster.clear();
        for (const r of msg.r as RosterEntry[]) this.roster.set(r.id, r);
        break;
      case 'welcome':
        this.pid = msg.pid;
        this.settings = msg.settings;
        if (this.state === 'connecting') this.setState('lobby');
        break;
      case 'lobby':
        this.lobbyPlayers = msg.players;
        this.settings = msg.settings;
        this.onlobby?.();
        break;
      case 'start':
        this.settings = msg.settings;
        this.map = getMap(msg.settings.map);
        this.resetMatch();
        this.setState('playing');
        break;
      case 'tolobby':
        this.resetMatch();
        this.setState('lobby');
        break;
      case 'pong':
        this.ping = Math.round(performance.now() - msg.c);
        break;
      case 'err':
        this.error = msg.msg;
        this.setState('closed');
        break;
    }
  }

  private resetMatch() {
    this.snaps = [];
    this.events = [];
    this.pending = [];
    this.pred = this.prevPred = null;
    this.me = null;
    this.latest = null;
    this.renderTick = 0;
    this.roster.clear();
  }

  private onSnapshot(s: Snapshot) {
    if (this.latest && s.k <= this.latest.k) return;
    this.lastSnapAt = performance.now();
    this.latest = s;
    this.snaps.push(s);
    if (this.snaps.length > 30) this.snaps.shift();
    if (this.renderTick === 0 || Math.abs(s.k - this.interpDelay - this.renderTick) > 15) this.renderTick = s.k - this.interpDelay;
    if (s.me) {
      this.me = s.me;
      this.reconcile(s);
    }
  }

  private reconcile(s: Snapshot) {
    const me = s.me!;
    if (!me.alive) { this.pred = this.prevPred = null; return; }
    const base: MoveState = { x: me.x, y: me.y, vx: me.vx, vy: me.vy, fuel: me.f, onGround: !!me.g, crouch: !!me.c, jetting: false, fuelDelay: me.fd, dropT: me.d };
    this.pending = this.pending.filter((i) => i.seq > s.a);
    const speed = me.sp && me.sp > 0 ? 1.35 : 1;
    for (const inp of this.pending) stepMovement(base, { mx: inp.mx, jet: !!(inp.f & IN_JET), down: !!(inp.f & IN_DOWN), speed }, this.map!, DT);
    if (this.pred) {
      const ex = this.pred.x + this.offX - base.x;
      const ey = this.pred.y + this.offY - base.y;
      if (Math.hypot(ex, ey) < 80) {
        this.offX = ex; this.offY = ey;
        // keep the previous frame in the same frame of reference
        if (this.prevPred) { this.prevPred.x += base.x - this.pred.x; this.prevPred.y += base.y - this.pred.y; }
      } else {
        this.offX = this.offY = 0;
        this.prevPred = copyMove(base);
      }
    } else {
      this.prevPred = copyMove(base);
      this.offX = this.offY = 0;
    }
    this.pred = base;
  }

  /** Called every frame. sample() is called once per 30 Hz tick to build an input. */
  update(dtMs: number, sample: () => Omit<PlayerInput, 'seq'>, hostTick?: () => void) {
    if (this.state !== 'playing') return;
    const dt = Math.min(dtMs, 250) / 1000;
    this.acc += dt;
    let n = 0;
    while (this.acc >= DT && n < 5) {
      this.acc -= DT;
      n++;
      const inp: PlayerInput = { seq: ++this.seq, ...sample() };
      this.pending.push(inp);
      if (this.pending.length > 90) this.pending.shift();
      if (this.pred && this.map) {
        this.prevPred = copyMove(this.pred);
        stepMovement(this.pred, { mx: inp.mx, jet: !!(inp.f & IN_JET), down: !!(inp.f & IN_DOWN), speed: this.me?.sp && this.me.sp > 0 ? 1.35 : 1 }, this.map, DT);
      }
      const last = this.pending.slice(-3).map((i) => [i.seq, +i.mx.toFixed(2), +i.aim.toFixed(3), i.f]);
      this.link.send(JSON.stringify({ t: 'i', l: last }), false);
      hostTick?.();
    }
    if (n === 5) this.acc = 0;
    // decay prediction error smoothly
    const k = Math.exp(-dt * 12);
    this.offX *= k; this.offY *= k;

    // advance interpolation clock, gently steering towards latest - delay
    if (this.latest) {
      this.renderTick += dt * TICK_RATE;
      const target = this.latest.k - this.interpDelay + this.acc / DT * (this.link.kind === 'loop' ? 1 : 0);
      const diff = target - this.renderTick;
      if (Math.abs(diff) > 10) this.renderTick = target;
      else this.renderTick += diff * Math.min(1, dt * 4);
    }
    // release events whose time has come
    if (this.events.length) {
      const due: GameEvent[] = [];
      const rest: GameEvent[] = [];
      for (const e of this.events) {
        const own = e.e === 'shot' && e.o === this.pid;
        if (own || e.k <= this.renderTick + 0.5 || this.events.length > 400) due.push(e); else rest.push(e);
      }
      this.events = rest;
      for (const e of due) this.onevent?.(e, e.e === 'shot' && e.o === this.pid);
    }
    // ping
    this.pingTimer += dt;
    if (this.pingTimer > 2 && this.link.kind !== 'loop') {
      this.pingTimer = 0;
      this.link.send(JSON.stringify({ t: 'ping', c: performance.now() }), false);
    }
  }

  get alpha(): number { return this.acc / DT; }
  get stale(): boolean { return this.lastSnapAt > 0 && performance.now() - this.lastSnapAt > 3000; }

  /** Interpolated players (remote) at the current render time. */
  viewPlayers(out: ViewPlayer[]): ViewPlayer[] {
    out.length = 0;
    const { a, b, t } = this.bracket();
    if (!a) return out;
    for (const pa of a.P) {
      const pb = b?.P.find((q) => q[0] === pa[0]);
      if (!pb || !(pa[4] & SF_ALIVE) || !(pb[4] & SF_ALIVE) || Math.hypot(pb[1] - pa[1], pb[2] - pa[2]) > 120) {
        const src = (t > 0.5 && pb) ? pb : pa;
        out.push({ id: src[0], x: src[1], y: src[2], aim: src[3] / 100, flags: src[4], hp: src[5], w: src[6], vx: src[7] });
      } else {
        let da = pb[3] - pa[3];
        if (da > 314) da -= 628; else if (da < -314) da += 628;
        out.push({ id: pa[0], x: pa[1] + (pb[1] - pa[1]) * t, y: pa[2] + (pb[2] - pa[2]) * t, aim: (pa[3] + da * t) / 100, flags: t < 0.5 ? pa[4] : pb[4], hp: pb[5], w: t < 0.5 ? pa[6] : pb[6], vx: pa[7] + (pb[7] - pa[7]) * t });
      }
    }
    return out;
  }

  viewProjs(out: ViewProj[]): ViewProj[] {
    out.length = 0;
    const { a, b, t } = this.bracket();
    if (!a) return out;
    for (const ra of a.R) {
      const rb = b?.R.find((q) => q[0] === ra[0]);
      if (rb) out.push({ id: ra[0], type: ra[1], x: ra[2] + (rb[2] - ra[2]) * t, y: ra[3] + (rb[3] - ra[3]) * t, rot: rb[4] / 100 });
      else out.push({ id: ra[0], type: ra[1], x: ra[2], y: ra[3], rot: ra[4] / 100 });
    }
    return out;
  }

  private bracket(): { a: Snapshot | null; b: Snapshot | null; t: number } {
    const s = this.snaps;
    if (!s.length) return { a: null, b: null, t: 0 };
    const rt = this.renderTick;
    if (rt <= s[0].k) return { a: s[0], b: null, t: 0 };
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i].k <= rt) {
        const b = s[i + 1] ?? null;
        if (!b) return { a: s[i], b: null, t: 0 };
        return { a: s[i], b, t: (rt - s[i].k) / (b.k - s[i].k) };
      }
    }
    return { a: s[s.length - 1], b: null, t: 0 };
  }

  /** Predicted, smoothed position of the local player. */
  localPos(): { x: number; y: number; m: MoveState } | null {
    if (!this.pred) return null;
    const a = this.alpha;
    const p = this.prevPred ?? this.pred;
    return { x: p.x + (this.pred.x - p.x) * a + this.offX, y: p.y + (this.pred.y - p.y) * a + this.offY, m: this.pred };
  }

  leave() {
    try { this.link.send(JSON.stringify({ t: 'bye' }), true); } catch { /* */ }
    this.state = 'closed';
    const l = this.link;
    l.onclose = null;
    setTimeout(() => l.close(), 150);
  }
}
