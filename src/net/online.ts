import { MultiBroker } from './mqtt.ts';
import { type RtcLink, acceptAnswerRaw, answerOfferRaw, createOfferRaw } from './rtc.ts';
import type { GameMeta } from './ws.ts';

/**
 * Online matchmaking: short join codes, share links and an automatic "games on your network" list.
 * Free public MQTT brokers only carry the WebRTC introduction; game data flows directly between devices.
 */

const NS = 'jetpack-skirmish/v1';
const DEFAULT_BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function param(name: string): string | null {
  try { return new URLSearchParams(location.search).get(name) ?? localStorage.getItem('js.' + name); } catch { return null; }
}

export function brokerUrls(): string[] {
  const p = param('brokers');
  return p ? p.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_BROKERS;
}

export function newCode(): string {
  const a = new Uint32Array(5);
  crypto.getRandomValues(a);
  return [...a].map((n) => ALPHA[n % ALPHA.length]).join('');
}

export function normalizeCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0').slice(0, 5);
}

export function joinLink(code: string): string {
  return `${location.origin}${location.pathname}#join=${code}`;
}

let netIdPromise: Promise<string | null> | null = null;

/** Identifies "the same network" by the public IP address (hashed) seen by a STUN server. */
export function networkId(): Promise<string | null> {
  const forced = param('net');
  if (forced) return Promise.resolve(forced);
  if (netIdPromise) return netIdPromise;
  netIdPromise = (async () => {
    try {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] });
      pc.createDataChannel('probe');
      const ips = new Set<string>();
      const done = new Promise<void>((res) => {
        const t = setTimeout(res, 2500);
        pc.onicecandidate = (e) => {
          if (!e.candidate) { clearTimeout(t); res(); return; }
          const m = e.candidate.candidate.match(/ (\d+\.\d+\.\d+\.\d+) \d+ typ srflx/);
          if (m) { ips.add(m[1]); clearTimeout(t); setTimeout(res, 300); }
        };
      });
      await pc.setLocalDescription(await pc.createOffer());
      await done;
      pc.close();
      const ip = [...ips].sort()[0];
      if (!ip) return null;
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('jetpack-skirmish|' + ip));
      return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return null;
    }
  })();
  const p = netIdPromise;
  p.then((v) => { if (!v) netIdPromise = null; });
  return p;
}

export interface ListedGame extends GameMeta { code: string; seen: number }

// ------------------------------------------------------------------ host
export class OnlineHost {
  code: string;
  private broker: MultiBroker;
  private netId: string | null;
  private meta: GameMeta;
  private timer: ReturnType<typeof setInterval>;
  private pending = new Map<string, { link: RtcLink; t: number; sdp: string; answered: boolean }>();
  private onLink: (l: RtcLink) => void;
  locked = false;

  private constructor(code: string, broker: MultiBroker, netId: string | null, meta: GameMeta, onLink: (l: RtcLink) => void) {
    this.code = code;
    this.broker = broker;
    this.netId = netId;
    this.meta = meta;
    this.onLink = onLink;
    broker.subscribe(`${NS}/r/${code}/h`);
    broker.onmessage = (topic, payload) => { if (topic.endsWith('/h')) void this.onSignal(payload); };
    broker.onstatus = () => this.publishMeta();
    this.timer = setInterval(() => { this.publishMeta(); this.cleanup(); }, 8000);
    this.publishMeta();
  }

  static async start(meta: GameMeta, onLink: (l: RtcLink) => void): Promise<OnlineHost> {
    const code = newCode();
    const netId = await networkId();
    const lobbyTopic = netId ? `${NS}/net/${netId}/${code}` : null;
    const broker = new MultiBroker(brokerUrls(), lobbyTopic ? { topic: lobbyTopic, payload: '', retain: true } : null);
    try { await broker.ready(); } catch (e) { broker.close(); throw e; }
    return new OnlineHost(code, broker, netId, meta, onLink);
  }

  get listed(): boolean { return !!this.netId; }

  setMeta(m: GameMeta) {
    this.meta = m;
    this.publishMeta();
  }

  private publishMeta() {
    if (!this.netId) return;
    this.broker.publish(`${NS}/net/${this.netId}/${this.code}`, JSON.stringify({ ...this.meta, code: this.code, ts: Date.now() }), true);
  }

  private async onSignal(raw: string) {
    let m: any;
    try { m = JSON.parse(raw); } catch { return; }
    const from = String(m.from || '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
    if (!from) return;
    if (m.t === 'knock') {
      if (this.meta.players >= this.meta.max) { this.reply(from, { t: 'full' }); return; }
      let p = this.pending.get(from);
      if (!p) {
        const o = await createOfferRaw();
        if (this.pending.has(from)) { o.link.close(); p = this.pending.get(from)!; }
        else {
          p = { link: o.link, t: Date.now(), sdp: o.sdp, answered: false };
          this.pending.set(from, p);
          o.link.ready.then(() => { this.pending.delete(from); this.onLink(o.link); });
        }
      }
      this.reply(from, { t: 'offer', sdp: p.sdp, locked: this.locked, name: this.meta.name });
    } else if (m.t === 'answer' && typeof m.sdp === 'string') {
      const p = this.pending.get(from);
      if (!p || p.answered) return;
      p.answered = true;
      try { await acceptAnswerRaw(p.link, m.sdp); } catch { /* ignore */ }
    }
  }

  private reply(to: string, msg: object) {
    this.broker.publish(`${NS}/r/${this.code}/c/${to}`, JSON.stringify(msg));
  }

  private cleanup() {
    const now = Date.now();
    for (const [k, p] of this.pending) if (now - p.t > 40000) { p.link.close(); this.pending.delete(k); }
  }

  close() {
    clearInterval(this.timer);
    if (this.netId) this.broker.publish(`${NS}/net/${this.netId}/${this.code}`, '', true);
    for (const p of this.pending.values()) p.link.close();
    this.pending.clear();
    const b = this.broker;
    setTimeout(() => b.close(), 300);
  }
}

// ------------------------------------------------------------------ joiner
export async function joinByCode(code: string, askPassword: (name: string) => Promise<string | null>, onStatus?: (s: string) => void): Promise<{ link: RtcLink; pw?: string }> {
  code = normalizeCode(code);
  if (code.length !== 5) throw new Error('Codes have 5 letters/numbers.');
  const broker = new MultiBroker(brokerUrls());
  try {
    onStatus?.('Connecting to matchmaking…');
    await broker.ready();
    const me = Math.random().toString(36).slice(2, 12);
    broker.subscribe(`${NS}/r/${code}/c/${me}`);
    onStatus?.('Looking for the game…');
    const offer = await new Promise<{ sdp: string; locked: boolean; name: string }>((res, rej) => {
      let tries = 0;
      const knock = () => {
        if (tries++ >= 6) { clearInterval(iv); rej(new Error(`No game found with code ${code}. Check the code, and that the host still has the lobby open.`)); return; }
        broker.publish(`${NS}/r/${code}/h`, JSON.stringify({ t: 'knock', from: me }));
      };
      const iv = setInterval(knock, 1500);
      setTimeout(knock, 300);
      broker.onmessage = (_t, p) => {
        let m: any;
        try { m = JSON.parse(p); } catch { return; }
        if (m.t === 'full') { clearInterval(iv); rej(new Error('That game is full.')); }
        if (m.t === 'offer' && typeof m.sdp === 'string') { clearInterval(iv); res({ sdp: m.sdp, locked: !!m.locked, name: String(m.name || code) }); }
      };
    });
    broker.onmessage = null;
    let pw: string | undefined;
    if (offer.locked) {
      const v = await askPassword(offer.name);
      if (v === null) throw new Error('cancelled');
      pw = v;
    }
    onStatus?.('Connecting…');
    const ans = await answerOfferRaw(offer.sdp);
    const send = () => broker.publish(`${NS}/r/${code}/h`, JSON.stringify({ t: 'answer', from: me, sdp: ans.sdp }));
    send();
    const resend = setInterval(send, 2000);
    try {
      await Promise.race([
        ans.link.ready,
        new Promise((_r, rej) => setTimeout(() => rej(new Error('Found the game but could not connect. Make sure you are on the same WiFi/network as the host.')), 15000)),
      ]);
    } catch (e) { clearInterval(resend); ans.link.close(); throw e; }
    clearInterval(resend);
    return { link: ans.link, pw };
  } finally {
    setTimeout(() => broker.close(), 500);
  }
}

// ------------------------------------------------------------------ lobby list
export class LobbyWatcher {
  games = new Map<string, ListedGame>();
  onchange: (() => void) | null = null;
  status: 'starting' | 'online' | 'offline' | 'nonet' = 'starting';
  private broker: MultiBroker | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  async start() {
    const netId = await networkId();
    if (this.stopped) return;
    if (!netId) { this.status = 'nonet'; this.onchange?.(); return; }
    const b = new MultiBroker(brokerUrls());
    this.broker = b;
    b.onmessage = (topic, payload) => {
      const code = topic.split('/').pop()!;
      if (!payload) { if (this.games.delete(code)) this.onchange?.(); return; }
      try {
        const m = JSON.parse(payload);
        if (typeof m.ts === 'number' && Math.abs(Date.now() - m.ts) > 90000) return; // stale listing
        this.games.set(code, { ...m, code, seen: Date.now() });
        this.onchange?.();
      } catch { /* ignore */ }
    };
    b.subscribe(`${NS}/net/${netId}/+`);
    try { await b.ready(); this.status = 'online'; } catch { this.status = 'offline'; }
    b.onstatus = () => { this.status = b.connected ? 'online' : 'offline'; this.onchange?.(); };
    this.onchange?.();
    this.timer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [k, g] of this.games) if (now - g.seen > 25000) { this.games.delete(k); changed = true; }
      if (changed) this.onchange?.();
    }, 3000);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.broker?.close();
  }
}
