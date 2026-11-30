import type { Link } from './transport.ts';

/** Optional transport: the Node LAN server relays all traffic over WebSocket (laptop hosting). */

export interface LanInfo { lan: true; ips: string[]; port: number; host: boolean }
let info: LanInfo | null = null;

export async function lanServerAvailable(): Promise<boolean> {
  if (location.protocol !== 'http:') return false; // the LAN server is plain http
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('./lan-info', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return false;
    const j = await r.json();
    if (j && j.lan === true) { info = j; return true; }
  } catch { /* not served by the LAN server */ }
  return false;
}

export function lanInfo(): LanInfo | null { return info; }

export interface GameMeta { name: string; host: string; mode: 'ffa' | 'tdm' | 'koth'; map: string; players: number; max: number; locked: boolean; playing: boolean }
export interface GameEntry extends GameMeta { id: number }

export async function listGames(): Promise<GameEntry[]> {
  const r = await fetch('./games', { cache: 'no-store' });
  if (!r.ok) throw new Error('LAN server not reachable');
  return r.json();
}

function wsUrl(query: string) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${query}`;
}

class WsClientLink implements Link {
  readonly kind = 'ws' as const;
  onmessage: ((m: string) => void) | null = null;
  onclose: (() => void) | null = null;
  open = false;
  ws: WebSocket;
  private done = false;
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (e) => this.onmessage?.(String(e.data));
    ws.onclose = () => { this.open = false; if (!this.done) { this.done = true; this.onclose?.(); } };
  }
  send(msg: string) { if (this.ws.readyState === 1) this.ws.send(msg); }
  close() { this.open = false; try { this.ws.close(); } catch { /* */ } }
}

/** Virtual link for one client, multiplexed over the host's single WebSocket. */
class WsPeerLink implements Link {
  readonly kind = 'ws' as const;
  onmessage: ((m: string) => void) | null = null;
  onclose: (() => void) | null = null;
  open = true;
  private ws: WebSocket;
  private id: number;
  constructor(ws: WebSocket, id: number) { this.ws = ws; this.id = id; }
  send(msg: string) { if (this.open && this.ws.readyState === 1) this.ws.send(JSON.stringify({ to: this.id, d: msg })); }
  close() {
    if (!this.open) return;
    this.open = false;
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ to: this.id, kick: true }));
    this.onclose?.();
  }
  drop() { if (!this.open) return; this.open = false; this.onclose?.(); }
}

function connect(query: string): Promise<WebSocket> {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl(query));
    const t = setTimeout(() => { ws.close(); rej(new Error('LAN server did not answer.')); }, 5000);
    ws.onopen = () => { clearTimeout(t); res(ws); };
    ws.onerror = () => { clearTimeout(t); rej(new Error('Could not reach the LAN server.')); };
  });
}

export async function wsJoin(gameId: number): Promise<Link> {
  const ws = await connect(`role=client&game=${gameId}`);
  const l = new WsClientLink(ws);
  l.open = true;
  return l;
}

export interface HostAcceptor { close(): void; setMeta(m: GameMeta): void }

/** Registers a game with the LAN server; calls onLink for every client that connects. */
export async function wsHostAcceptor(onLink: (l: Link) => void, meta: GameMeta): Promise<HostAcceptor> {
  const ws = await connect(`role=host&name=${encodeURIComponent(meta.name)}`);
  ws.send(JSON.stringify({ meta }));
  const peers = new Map<number, WsPeerLink>();
  ws.onmessage = (e) => {
    let m: any;
    try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m.join) { const l = new WsPeerLink(ws, m.join); peers.set(m.join, l); onLink(l); }
    else if (m.leave) { peers.get(m.leave)?.drop(); peers.delete(m.leave); }
    else if (m.from) peers.get(m.from)?.onmessage?.(m.d);
  };
  ws.onclose = () => { for (const p of peers.values()) p.drop(); peers.clear(); };
  return {
    close: () => ws.close(),
    setMeta: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify({ meta: m })); },
  };
}
