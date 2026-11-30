import { World } from '../sim/world.ts';
import { BotBrain, BOT_NAMES } from '../sim/bot.ts';
import type { MatchSettings, PlayerInput } from '../sim/types.ts';
import { MAX_PLAYERS, PROTOCOL_VERSION } from '../sim/constants.ts';
import type { Link } from './transport.ts';

export interface LobbyPlayer { id: number; name: string; color: number; cid: string; host: boolean; skin: number }

interface Peer {
  link: Link;
  pid: number;
  cid: string;
  lastHeard: number;
}

const BOT_COLORS = [0x95a5a6, 0xd35400, 0x16a085, 0x8e44ad, 0xc0392b, 0x2980b9];

/**
 * Host-authoritative session. Owns the World and talks to every client (including the
 * host's own player through a loopback link) with the same JSON protocol.
 */
export class HostSession {
  settings: MatchSettings;
  world: World | null = null;
  phase: 'lobby' | 'playing' = 'lobby';
  lobby: LobbyPlayer[] = [];
  peers: Peer[] = [];
  private nextPid = 1;
  private rosterTimer = 0;
  private disconnected = new Map<number, number>(); // pid -> time of disconnect
  onchange: (() => void) | null = null;
  /** optional room password (LAN server games); never sent to clients */
  password = '';

  constructor(settings: MatchSettings) {
    this.settings = settings;
  }

  /** Attach a new client link; the client must send 'hello'. */
  addLink(link: Link) {
    let peer: Peer | null = null;
    link.onmessage = (raw) => {
      let msg: any;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!peer) {
        if (msg.t !== 'hello') return;
        if (msg.v !== PROTOCOL_VERSION) { link.send(JSON.stringify({ t: 'err', msg: 'Game version mismatch – reload both devices.' }), true); return; }
        peer = this.handleHello(link, msg);
        return;
      }
      peer.lastHeard = performance.now();
      this.handleMessage(peer, msg);
    };
    link.onclose = () => {
      if (peer) this.dropPeer(peer);
    };
  }

  private handleHello(link: Link, msg: { cid: string; name: string; color: number; pw?: string; skin?: number }): Peer | null {
    const skin = Math.max(0, Math.min(5, Number(msg.skin) | 0));
    if (this.password && link.kind !== 'loop' && String(msg.pw ?? '') !== this.password) {
      link.send(JSON.stringify({ t: 'err', msg: 'Wrong password.' }), true);
      setTimeout(() => link.close(), 300);
      return null;
    }
    const name = String(msg.name || 'Player').slice(0, 16);
    const color = Number(msg.color) | 0;
    const cid = String(msg.cid || Math.random());
    // rejoin?
    let lp = this.lobby.find((p) => p.cid === cid);
    const oldPeer = this.peers.find((p) => p.cid === cid);
    if (oldPeer) { this.peers = this.peers.filter((p) => p !== oldPeer); oldPeer.link.onclose = null; oldPeer.link.close(); }
    if (!lp) {
      const humans = this.lobby.length;
      if (humans >= Math.min(MAX_PLAYERS, this.settings.maxPlayers)) {
        link.send(JSON.stringify({ t: 'err', msg: 'Game is full.' }), true);
        setTimeout(() => link.close(), 500);
        return null;
      }
      lp = { id: this.nextPid++, name, color, cid, host: link.kind === 'loop', skin };
      this.lobby.push(lp);
    } else {
      lp.name = name; lp.color = color; lp.skin = skin;
    }
    this.disconnected.delete(lp.id);
    const peer: Peer = { link, pid: lp.id, cid, lastHeard: performance.now() };
    this.peers.push(peer);
    link.send(JSON.stringify({ t: 'welcome', pid: lp.id, settings: this.settings }), true);
    if (this.phase === 'playing' && this.world) {
      let p = this.world.players.get(lp.id);
      if (!p) { p = this.world.addPlayer(name, color, null, lp.id); this.fitBots(); }
      p.skin = skin;
      p.connected = true; p.name = name; p.color = color;
      p.queue.length = 0;
      p.lastSeq = 0;
      this.world.rosterDirty = true;
      link.send(JSON.stringify({ t: 'start', settings: this.settings }), true);
    }
    this.broadcastLobby();
    this.onchange?.();
    return peer;
  }

  private handleMessage(peer: Peer, msg: any) {
    switch (msg.t) {
      case 'i': {
        if (!this.world || !Array.isArray(msg.l)) return;
        for (const it of msg.l) {
          if (!Array.isArray(it)) continue;
          const inp: PlayerInput = { seq: +it[0] | 0, mx: Math.max(-1, Math.min(1, +it[1] || 0)), aim: +it[2] || 0, f: +it[3] | 0 };
          this.world.queueInput(peer.pid, inp);
        }
        break;
      }
      case 'ping':
        peer.link.send(JSON.stringify({ t: 'pong', c: msg.c }), false);
        break;
      case 'bye':
        this.dropPeer(peer, true);
        break;
    }
  }

  private dropPeer(peer: Peer, left = false) {
    if (!this.peers.includes(peer)) return;
    this.peers = this.peers.filter((p) => p !== peer);
    if (this.phase === 'lobby' || left) {
      this.lobby = this.lobby.filter((p) => p.id !== peer.pid);
      if (this.world) { this.world.removePlayer(peer.pid); this.fitBots(); }
    } else {
      this.disconnected.set(peer.pid, performance.now());
      const p = this.world?.players.get(peer.pid);
      if (p) { p.connected = false; p.alive = false; this.world!.rosterDirty = true; }
    }
    this.broadcastLobby();
    this.onchange?.();
  }

  kick(pid: number) {
    const peer = this.peers.find((p) => p.pid === pid);
    if (peer) { peer.link.send(JSON.stringify({ t: 'err', msg: 'Removed by host.' }), true); this.dropPeer(peer, true); setTimeout(() => peer.link.close(), 300); }
  }

  broadcastLobby() {
    const msg = JSON.stringify({ t: 'lobby', players: this.lobby.map(({ id, name, color, host }) => ({ id, name, color, host })), settings: this.settings, phase: this.phase });
    for (const p of this.peers) p.link.send(msg, true);
  }

  updateSettings(s: MatchSettings) {
    this.settings = s;
    if (this.phase === 'lobby') this.broadcastLobby();
  }

  startMatch() {
    const w = new World(this.settings);
    for (const lp of this.lobby) {
      const p = w.addPlayer(lp.name, lp.color, null, lp.id);
      p.skin = lp.skin;
      p.connected = this.peers.some((x) => x.pid === lp.id);
    }
    this.world = w;
    this.phase = 'playing';
    this.fitBots();
    const msg = JSON.stringify({ t: 'start', settings: this.settings });
    for (const p of this.peers) p.link.send(msg, true);
    this.onchange?.();
  }

  backToLobby() {
    this.phase = 'lobby';
    this.world = null;
    // forget players that are gone
    this.lobby = this.lobby.filter((lp) => this.peers.some((p) => p.pid === lp.id));
    this.disconnected.clear();
    for (const p of this.peers) p.link.send(JSON.stringify({ t: 'tolobby' }), true);
    this.broadcastLobby();
    this.onchange?.();
  }

  /** Keep bot count = min(settings.bots, maxPlayers - humans). */
  fitBots() {
    const w = this.world;
    if (!w) return;
    const humans = w.humanCount();
    const want = Math.max(0, Math.min(this.settings.bots, Math.min(MAX_PLAYERS, this.settings.maxPlayers) - humans));
    const bots = [...w.players.values()].filter((p) => p.bot);
    for (let i = bots.length; i < want; i++) {
      const used = new Set(bots.map((b) => b.name));
      const name = BOT_NAMES.find((n) => !used.has(n + ' (bot)')) ?? 'Bot';
      const b = w.addPlayer(name + ' (bot)', BOT_COLORS[i % BOT_COLORS.length], new BotBrain(this.settings.botDifficulty));
      b.skin = (i * 2 + 1) % 6;
      bots.push(b);
    }
    while (bots.length > want) {
      const b = bots.pop()!;
      w.removePlayer(b.id);
    }
  }

  /** Advance the simulation by one tick and send state to everybody. */
  tick() {
    const w = this.world;
    if (!w) return;
    w.step();
    // remove players that have been disconnected for a long time
    const now = performance.now();
    for (const [pid, t] of this.disconnected) {
      if (now - t > 90_000) {
        this.disconnected.delete(pid);
        w.removePlayer(pid);
        this.lobby = this.lobby.filter((p) => p.id !== pid);
        this.fitBots();
      }
    }
    // events
    if (w.events.length) {
      const ev = JSON.stringify({ t: 'e', l: w.events });
      w.events.length = 0;
      for (const p of this.peers) p.link.send(ev, true);
    }
    // roster
    this.rosterTimer++;
    if (w.rosterDirty || this.rosterTimer > 60) {
      w.rosterDirty = false;
      this.rosterTimer = 0;
      const msg = JSON.stringify({ t: 'roster', r: w.roster() });
      for (const p of this.peers) p.link.send(msg, true);
    }
    // snapshots: common part + per-client part
    const common = JSON.stringify(w.snapshotCommon());
    const head = common.slice(0, -1);
    for (const peer of this.peers) {
      const pl = w.players.get(peer.pid);
      const me = w.snapshotMe(peer.pid);
      peer.link.send(`${head},"a":${pl ? pl.lastSeq : 0}${me ? `,"me":${JSON.stringify(me)}` : ''}}`, false);
    }
  }

  close() {
    for (const p of this.peers) {
      try { p.link.send(JSON.stringify({ t: 'err', msg: 'Host ended the game.' }), true); } catch { /* */ }
      const l = p.link;
      setTimeout(() => l.close(), 200);
    }
    this.peers = [];
  }
}
