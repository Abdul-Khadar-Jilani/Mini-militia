import { TILE } from './constants.ts';
import { type GameMap, T_SOLID, lineOfSight, solidAtPx, tileAt } from './maps.ts';
import { heightOf } from './physics.ts';
import { type Difficulty, type PlayerInput, IN_DOWN, IN_FIRE, IN_GRENADE, IN_JET, IN_PICKUP, IN_RELOAD, IN_SWAP, IN_MELEE } from './types.ts';
import { WEAPONS } from './weapons.ts';
import type { Player, World } from './world.ts';

const PARAMS: Record<Difficulty, { react: number; aimErr: number; range: number; turn: number; grenade: number; burst: number }> = {
  easy: { react: 0.65, aimErr: 0.22, range: 520, turn: 4, grenade: 0.0015, burst: 0.55 },
  medium: { react: 0.35, aimErr: 0.11, range: 700, turn: 7, grenade: 0.004, burst: 0.8 },
  hard: { react: 0.17, aimErr: 0.045, range: 900, turn: 14, grenade: 0.008, burst: 1 },
};

// ---- navigation: breadth-first search over cells a player (1 tile wide, 2 tall) can occupy.
// With a jetpack almost every open cell is reachable, so the search treats open space as flyable.
const passCache = new WeakMap<GameMap, Uint8Array>();
function passable(m: GameMap): Uint8Array {
  let g = passCache.get(m);
  if (g) return g;
  g = new Uint8Array(m.cols * m.rows);
  for (let r = 1; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
    if (tileAt(m, c, r) !== T_SOLID && tileAt(m, c, r - 1) !== T_SOLID) g[r * m.cols + c] = 1;
  }
  passCache.set(m, g);
  return g;
}

function nearestFree(m: GameMap, g: Uint8Array, c: number, r: number): number {
  for (let d = 0; d < 6; d++) for (let dr = -d; dr <= d; dr++) for (let dc = -d; dc <= d; dc++) {
    const cc = c + dc, rr = r + dr;
    if (cc >= 0 && rr >= 0 && cc < m.cols && rr < m.rows && g[rr * m.cols + cc]) return rr * m.cols + cc;
  }
  return -1;
}

/** Returns the list of cell indices from start to goal (inclusive), or null. */
export function findPath(m: GameMap, x0: number, y0: number, x1: number, y1: number): number[] | null {
  const g = passable(m);
  const s = nearestFree(m, g, Math.floor(x0 / TILE), Math.floor((y0 - 1) / TILE));
  const t = nearestFree(m, g, Math.floor(x1 / TILE), Math.floor((y1 - 1) / TILE));
  if (s < 0 || t < 0) return null;
  const prev = new Int32Array(m.cols * m.rows).fill(-1);
  prev[s] = s;
  const q = new Int32Array(m.cols * m.rows);
  let head = 0, tail = 0;
  q[tail++] = s;
  const W = m.cols;
  while (head < tail) {
    const i = q[head++];
    if (i === t) break;
    const c = i % W;
    const nb = [c + 1 < W ? i + 1 : -1, c > 0 ? i - 1 : -1, i - W, i + W];
    for (const n of nb) {
      if (n < 0 || n >= g.length || prev[n] !== -1 || !g[n]) continue;
      prev[n] = i;
      q[tail++] = n;
    }
  }
  if (prev[t] === -1) return null;
  const path: number[] = [];
  for (let i = t; i !== s; i = prev[i]) path.push(i);
  path.push(s);
  return path.reverse();
}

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
  private lastSeen: { x: number; y: number; t: number } | null = null;
  private dodgeT = 0;
  private nadeCd = 0;
  private path: number[] | null = null;
  private pathGoal = { x: 0, y: 0 };
  private pathT = 0;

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
      if (w.teams && o.team === me.team) continue;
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
    if (best) this.lastSeen = { x: best.move.x, y: best.move.y - 20, t: 0 };
    else if (this.lastSeen) { this.lastSeen.t += dt; if (this.lastSeen.t > 8) this.lastSeen = null; }
    this.nadeCd -= dt;
    // lob a grenade where the enemy was last seen (they ducked behind cover)
    if (!best && this.lastSeen && this.lastSeen.t > 0.4 && this.lastSeen.t < 2.5 && this.diff !== 'easy' && me.grenades > 0 && this.nadeCd <= 0) {
      const ddx = this.lastSeen.x - eyeX, ddy = this.lastSeen.y - eyeY;
      const dd = Math.hypot(ddx, ddy);
      if (dd > 140 && dd < 480) {
        this.aim = Math.atan2(ddy - dd * 0.35, ddx);
        f |= IN_GRENADE;
        this.nadeCd = this.diff === 'hard' ? 4 : 7;
      }
    }
    // pick the right gun for the range
    const other = me.slots[1 - me.cur];
    if (best && other && (other.mag > 0 || other.res !== 0) && Math.random() < 0.08) {
      const score = (wid: string) => {
        if (bestD < 180) return ({ flamer: 6, shotgun: 5, smg: 4, laser: 3, pistol: 2, sniper: 1, rocket: 0 } as Record<string, number>)[wid] ?? 1;
        if (bestD > 480) return ({ sniper: 5, laser: 5, rocket: 4, smg: 2, pistol: 2, shotgun: 0, flamer: 0 } as Record<string, number>)[wid] ?? 1;
        return ({ smg: 5, laser: 5, rocket: 4, shotgun: 3, sniper: 3, pistol: 2, flamer: 1 } as Record<string, number>)[wid] ?? 1;
      };
      if (slot && score(other.w) > score(slot.w)) f |= IN_SWAP;
    }
    if (slot && slot.mag === 0 && slot.res === 0 && me.slots[1 - me.cur]) f |= IN_SWAP;
    if (!best && slot && slot.mag < WEAPONS[slot.w].mag * 0.5 && slot.res !== 0) f |= IN_RELOAD;

    // ---- movement goal
    this.goalT -= dt;
    const z = w.zone;
    const inZone = !!z && Math.hypot(m.x - z.x, m.y - 22 - z.y) < z.r * 0.8;
    const lowHp = me.hp < 35;
    if (best && inZone && z) {
      // hold the hill: strafe inside it while shooting
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafeT = 0.5 + Math.random(); this.strafe = Math.random() < 0.5 ? -1 : 1; }
      this.goal = { x: z.x + this.strafe * z.r * 0.4, y: z.y + 20 };
      this.goalT = 0.4;
    } else if (best && lowHp && this.diff !== 'easy' && this.healthGoal(w, me)) {
      this.goal = this.healthGoal(w, me);
      this.goalT = 0.6;
    } else if (best) {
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

    let g = this.goal!;
    // follow a path around walls unless the goal is in plain view
    this.pathT -= dt;
    const direct = Math.hypot(g.x - m.x, g.y - m.y) < 90 || lineOfSight(w.map, m.x, m.y - 22, g.x, g.y - 22);
    if (!direct) {
      if (!this.path || this.pathT <= 0 || Math.hypot(g.x - this.pathGoal.x, g.y - this.pathGoal.y) > 64) {
        this.path = findPath(w.map, m.x, m.y, g.x, g.y);
        this.pathGoal = { x: g.x, y: g.y };
        this.pathT = 0.7;
      }
      if (this.path && this.path.length > 1) {
        const W = w.map.cols;
        const here = Math.floor(m.x / TILE) + Math.floor((m.y - 1) / TILE) * W;
        let k = this.path.indexOf(here);
        if (k < 0) k = 0;
        // look a few cells ahead, as far as we can see
        let pick = this.path[Math.min(k + 1, this.path.length - 1)];
        for (let j = Math.min(k + 4, this.path.length - 1); j > k + 1; j--) {
          const cell = this.path[j];
          const wx = (cell % W) * TILE + TILE / 2, wy = (Math.floor(cell / W) + 1) * TILE - 2;
          if (lineOfSight(w.map, m.x, m.y - 22, wx, wy - 22)) { pick = cell; break; }
        }
        g = { x: (pick % W) * TILE + TILE / 2, y: (Math.floor(pick / W) + 1) * TILE - 2 };
      }
    } else this.path = null;
    const dx = g.x - m.x;
    const dy = g.y - m.y;
    if (Math.abs(dx) > (this.path ? 6 : 18)) mx = Math.sign(dx);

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
    // dodge: random jetpack hops while in a fight
    if (best && this.diff !== 'easy') {
      this.dodgeT -= dt;
      if (this.dodgeT <= 0) this.dodgeT = (this.diff === 'hard' ? 0.8 : 1.6) + Math.random() * 1.5;
      else if (this.dodgeT < 0.25 && m.fuel > 25) jet = true;
    }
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
    const nearPk = w.nearbyPickup(me);
    if (nearPk && (!best || bestD > 300)) {
      const cur = me.slots[me.cur];
      const better = nearPk.w !== 'pistol' && nearPk.w !== 'smg';
      if (!cur || cur.w === 'pistol' || !me.slots[1] || (better && (cur.w === 'smg' || cur.mag + Math.max(0, cur.res) < 5)) || Math.random() < 0.01) f |= IN_PICKUP;
    }
    // prefer the stronger weapon
    if (!best && me.slots[1 - me.cur] && me.slots[me.cur]?.w === 'pistol' && Math.random() < 0.05) f |= IN_SWAP;

    return { seq: this.seq, mx, aim: this.aim, f };
  }

  private groundBelow(w: World, x: number, y: number, tiles: number): boolean {
    for (let i = 0; i < tiles; i++) if (solidAtPx(w.map, x, y + 8 + i * TILE)) return true;
    return false;
  }

  private healthGoal(w: World, me: Player): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null, bd = 900;
    for (const p of w.pickups) {
      if (!p.active || p.kind !== 'h') continue;
      const d = Math.hypot(p.x - me.move.x, p.y - me.move.y);
      if (d < bd) { bd = d; best = { x: p.x, y: p.y + 10 }; }
    }
    return best;
  }

  private pickGoal(w: World, me: Player): { x: number; y: number } {
    // hill first in King of the Hill
    if (w.zone && Math.random() < 0.75) return { x: w.zone.x + (Math.random() - 0.5) * w.zone.r, y: w.zone.y + 20 };
    if (me.hp < 50) { const hg = this.healthGoal(w, me); if (hg) return hg; }
    // grab a nearby power-up
    for (const p of w.pickups) {
      if (p.active && p.kind === 'p' && Math.hypot(p.x - me.move.x, p.y - me.move.y) < 700 && Math.random() < 0.7) return { x: p.x, y: p.y + 10 };
    }
    // weak weapons: go get a better one
    const weak = me.slots.every((sl) => !sl || sl.w === 'pistol' || sl.w === 'smg');
    if (weak && Math.random() < 0.6) {
      let bp: { x: number; y: number } | null = null, bd = 1100;
      for (const p of w.pickups) {
        if (!p.active || p.kind !== 'w' || p.w === 'smg' || p.w === 'pistol') continue;
        const d = Math.hypot(p.x - me.move.x, p.y - me.move.y);
        if (d < bd) { bd = d; bp = { x: p.x, y: p.y + 10 }; }
      }
      if (bp) return bp;
    }
    // chase the last enemy we saw
    if (this.lastSeen && Math.random() < 0.6) return { x: this.lastSeen.x, y: this.lastSeen.y + 20 };
    // team play: stick with a teammate
    if (w.teams && Math.random() < 0.3) {
      const mates = [...w.players.values()].filter((o) => o !== me && o.alive && o.team === me.team);
      if (mates.length) { const o = mates[Math.floor(Math.random() * mates.length)]; return { x: o.move.x + (Math.random() - 0.5) * 120, y: o.move.y }; }
    }
    // go to a pickup sometimes, otherwise a random spawn point or a random enemy's last position
    const r = Math.random();
    if (r < 0.35) {
      const pks = w.pickups.filter((p) => p.active && (p.kind === 'w' ? !me.slots.some((s) => s && s.w === p.w) : me.hp < 70));
      if (pks.length) { const p = pks[Math.floor(Math.random() * pks.length)]; return { x: p.x, y: p.y + 10 }; }
    }
    if (r < 0.7) {
      const enemies = [...w.players.values()].filter((o) => o !== me && o.alive && (!w.teams || o.team !== me.team));
      if (enemies.length) { const o = enemies[Math.floor(Math.random() * enemies.length)]; return { x: o.move.x, y: o.move.y }; }
    }
    const s = w.map.spawns[Math.floor(Math.random() * w.map.spawns.length)];
    return { x: s.x, y: s.y };
  }
}
