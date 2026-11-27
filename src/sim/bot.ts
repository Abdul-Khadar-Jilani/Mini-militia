import { TILE } from './constants.ts';
import { lineOfSight, solidAtPx } from './maps.ts';
import { heightOf } from './physics.ts';
import { type Difficulty, type PlayerInput, IN_DOWN, IN_FIRE, IN_GRENADE, IN_JET, IN_PICKUP, IN_RELOAD, IN_SWAP, IN_MELEE } from './types.ts';
import { WEAPONS } from './weapons.ts';
import type { Player, World } from './world.ts';

const PARAMS: Record<Difficulty, { react: number; aimErr: number; range: number; turn: number; grenade: number; burst: number }> = {
  easy: { react: 0.65, aimErr: 0.22, range: 520, turn: 4, grenade: 0.0015, burst: 0.55 },
  medium: { react: 0.35, aimErr: 0.11, range: 700, turn: 7, grenade: 0.004, burst: 0.8 },
  hard: { react: 0.17, aimErr: 0.045, range: 900, turn: 14, grenade: 0.008, burst: 1 },
};

export const BOT_NAMES = ['Bolt', 'Rivet', 'Pixel', 'Sprocket', 'Nova', 'Zippy', 'Gizmo', 'Turbo', 'Comet', 'Widget', 'Blip', 'Ziggy'];

export class BotBrain {
  diff: Difficulty;
  private seq = 0;
  private target: number | null = null;
  private seenFor = 0;
  private goal: { x: number; y: number } | null = null;
  private goalT = 0;
  private stuckT = 0;
  private lastPos = { x: 0, y: 0 };
  private refuel = false;
  private aim = 0;
  private aimNoise = 0;
  private noiseT = 0;
  private strafe = 1;
  private strafeT = 0;
  private holdFire = 0;

  constructor(diff: Difficulty) {
    this.diff = diff;
  }

  think(w: World, me: Player): PlayerInput {
    const P = PARAMS[this.diff];
    const dt = 1 / 30;
    this.seq++;
    let f = 0;
    let mx = 0;
    if (!me.alive) { this.target = null; return { seq: this.seq, mx: 0, aim: this.aim, f: 0 }; }

    const m = me.move;
    const eyeX = m.x, eyeY = m.y - heightOf(m) * 0.7;

    // ---- target selection
    let best: Player | null = null, bestD = P.range;
    for (const o of w.players.values()) {
      if (o === me || !o.alive) continue;
      if (w.settings.mode === 'tdm' && o.team === me.team) continue;
      const ox = o.move.x, oy = o.move.y - heightOf(o.move) / 2;
      const d = Math.hypot(ox - eyeX, oy - eyeY) * (o.id === this.target ? 0.8 : 1);
      if (d < bestD && lineOfSight(w.map, eyeX, eyeY, ox, oy)) { bestD = d; best = o; }
    }
    if (best) {
      if (best.id !== this.target) { this.target = best.id; this.seenFor = 0; }
      this.seenFor += dt;
    } else { this.target = null; this.seenFor = 0; }

    // ---- aim
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noiseT = 0.4 + Math.random() * 0.4; this.aimNoise = (Math.random() * 2 - 1) * P.aimErr; }
    let desiredAim = this.aim;
    if (best) {
      const slot = me.slots[me.cur];
      const speed = slot ? WEAPONS[slot.w].speed : 1500;
      const ox = best.move.x, oy = best.move.y - heightOf(best.move) * 0.55;
      const lead = Math.hypot(ox - eyeX, oy - eyeY) / speed;
      desiredAim = Math.atan2(oy + best.move.vy * lead * 0.5 - eyeY, ox + best.move.vx * lead - eyeX) + this.aimNoise;
    } else if (Math.abs(m.vx) > 20) desiredAim = m.vx > 0 ? 0 : Math.PI;
    let da = desiredAim - this.aim;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const maxTurn = P.turn * dt;
    this.aim += Math.max(-maxTurn, Math.min(maxTurn, da));

    // ---- shooting
    const slot = me.slots[me.cur];
    if (best && this.seenFor > P.react && Math.abs(da) < 0.35) {
      const d = WEAPONS[slot ? slot.w : 'pistol'];
      const tooFar = bestD > d.speed * d.life * 0.95;
      if (!tooFar) {
        if (this.holdFire <= 0) {
          f |= IN_FIRE;
          if (Math.random() > P.burst) this.holdFire = 0.35;
        } else this.holdFire -= dt;
        // semi-auto weapons need trigger release; alternate frames
        if (slot && !d.auto && this.seq % 2 === 0) f &= ~IN_FIRE;
      }
      if (bestD < 42 && me.meleeCd <= 0) f |= IN_MELEE;
      if (me.grenades > 0 && bestD > 150 && bestD < 520 && Math.random() < P.grenade * 30 * dt) f |= IN_GRENADE;
      // rockets point blank are suicide
      if (slot && slot.w === 'rocket' && bestD < 130) {
        f &= ~IN_FIRE;
        if (me.slots[1 - me.cur]) f |= IN_SWAP;
      }
    }
    if (slot && slot.mag === 0 && slot.res === 0 && me.slots[1 - me.cur]) f |= IN_SWAP;
    if (!best && slot && slot.mag < WEAPONS[slot.w].mag * 0.5 && slot.res !== 0) f |= IN_RELOAD;

    // ---- movement goal
    this.goalT -= dt;
    if (best) {
      const keep = slot && (slot.w === 'sniper' || slot.w === 'rocket') ? 380 : 200;
      const dir = Math.sign(best.move.x - m.x) || 1;
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafeT = 0.6 + Math.random() * 1.2; this.strafe = Math.random() < 0.5 ? -1 : 1; }
      const gx = bestD > keep ? best.move.x : m.x + this.strafe * 120 - dir * (bestD < keep * 0.6 ? 80 : 0);
      this.goal = { x: gx, y: best.move.y - (Math.random() < 0.02 ? 120 : 0) };
      this.goalT = 0.5;
    } else if (!this.goal || this.goalT <= 0 || Math.hypot(this.goal.x - m.x, this.goal.y - m.y) < 40) {
      this.goal = this.pickGoal(w, me);
      this.goalT = 6 + Math.random() * 4;
    }

    const g = this.goal!;
    const dx = g.x - m.x;
    const dy = g.y - m.y;
    if (Math.abs(dx) > 18) mx = Math.sign(dx);

    // fuel management
    if (m.fuel < 8) this.refuel = true;
    if (this.refuel && (m.fuel > 60 || !m.onGround && m.fuel > 30)) this.refuel = false;

    let jet = false;
    if (dy < -40) jet = true; // goal above
    // wall ahead -> fly over it
    const ahead = m.x + Math.sign(mx || 1) * 24;
    if (mx !== 0 && (solidAtPx(w.map, ahead, m.y - 10) || solidAtPx(w.map, ahead, m.y - 38))) jet = true;
    // gap ahead with goal at same height or above -> hop
    if (mx !== 0 && m.onGround && !solidAtPx(w.map, ahead, m.y + 6) && dy < 20 && !this.groundBelow(w, ahead, m.y, 5)) jet = true;
    // don't fall too fast when goal is level
    if (!m.onGround && m.vy > 250 && dy < 40) jet = true;
    if (this.refuel && m.onGround) jet = false;
    if (dy > 60 && m.onGround) f |= IN_DOWN; // drop through platforms
    if (jet) f |= IN_JET;

    // stuck detection
    const moved = Math.hypot(m.x - this.lastPos.x, m.y - this.lastPos.y);
    if (moved < 1.5 && (mx !== 0 || jet)) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    this.lastPos = { x: m.x, y: m.y };
    if (this.stuckT > 1.0) {
      this.stuckT = 0;
      this.goal = { x: m.x + (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 300), y: m.y + (Math.random() < 0.5 ? 150 : -150) };
      this.goalT = 2;
    }

    // weapon pickups when no enemy around
    if (!best && w.nearbyPickup(me)) {
      const cur = me.slots[me.cur];
      if (!cur || cur.w === 'pistol' || !me.slots[1] || Math.random() < 0.02) f |= IN_PICKUP;
    }
    // prefer the stronger weapon
    if (!best && me.slots[1 - me.cur] && me.slots[me.cur]?.w === 'pistol' && Math.random() < 0.05) f |= IN_SWAP;

    return { seq: this.seq, mx, aim: this.aim, f };
  }

  private groundBelow(w: World, x: number, y: number, tiles: number): boolean {
    for (let i = 0; i < tiles; i++) if (solidAtPx(w.map, x, y + 8 + i * TILE)) return true;
    return false;
  }

  private pickGoal(w: World, me: Player): { x: number; y: number } {
    // go to a pickup sometimes, otherwise a random spawn point or a random enemy's last position
    const r = Math.random();
    if (r < 0.35) {
      const pks = w.pickups.filter((p) => p.active && (p.kind === 'w' ? !me.slots.some((s) => s && s.w === p.w) : me.hp < 70));
      if (pks.length) { const p = pks[Math.floor(Math.random() * pks.length)]; return { x: p.x, y: p.y + 10 }; }
    }
    if (r < 0.7) {
      const enemies = [...w.players.values()].filter((o) => o !== me && o.alive && (w.settings.mode !== 'tdm' || o.team !== me.team));
      if (enemies.length) { const o = enemies[Math.floor(Math.random() * enemies.length)]; return { x: o.move.x, y: o.move.y }; }
    }
    const s = w.map.spawns[Math.floor(Math.random() * w.map.spawns.length)];
    return { x: s.x, y: s.y };
  }
}
