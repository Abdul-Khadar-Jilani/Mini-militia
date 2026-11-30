import { DT, HP_MAX, MAX_GRENADES, PH, PW, REGEN_DELAY, REGEN_RATE, SPAWN_PROTECT, START_GRENADES, TILE, TICK_RATE } from './constants.ts';
import { type GameMap, getMap, lineOfSight, solidAtPx } from './maps.ts';
import { type MoveState, heightOf, newMoveState, stepMovement } from './physics.ts';
import {
  type GameEvent, type MatchSettings, type PlayerInput, type RosterEntry, type SnapMe, type SnapPlayer, type Snapshot,
  EDGE_MASK, IN_DOWN, IN_FIRE, IN_GRENADE, IN_JET, IN_MELEE, IN_PICKUP, IN_RELOAD, IN_SWAP,
  SF_ALIVE, SF_CROUCH, SF_DMG, SF_GROUND, SF_JET, SF_PROT, SF_RELOAD, SF_SHIELD, SF_SPEED, emptyInput, isTeamMode,
} from './types.ts';
import { GRENADE, HEADSHOT_MULT, MELEE, POWER_IDS, POWERS, type PowerId, ROCKET_SPLASH, SHIELD_ARMOR, WEAPON_IDS, WEAPONS, type WeaponId } from './weapons.ts';
import { BotBrain } from './bot.ts';

export interface Slot { w: WeaponId; mag: number; res: number }

export interface Player {
  id: number;
  name: string;
  color: number;
  team: number;
  bot: BotBrain | null;
  connected: boolean;
  move: MoveState;
  aim: number;
  hp: number;
  alive: boolean;
  respawnT: number;
  protT: number;
  sinceDamage: number;
  slots: (Slot | null)[];
  cur: number;
  fireCd: number;
  reloadT: number;
  grenades: number;
  grenadeCd: number;
  meleeCd: number;
  kills: number;
  deaths: number;
  lastSeq: number;
  lastInput: PlayerInput;
  firedLatch: boolean;
  queue: PlayerInput[];
  armor: number;
  speedT: number;
  dmgT: number;
  skin: number;
  st: { fired: number; hits: number; dmg: number; streak: number; best: number; hs: number };
}

export interface Bullet { id: number; x: number; y: number; vx: number; vy: number; life: number; owner: number; w: WeaponId; dmg: number }
export interface Proj { id: number; type: 0 | 1; x: number; y: number; vx: number; vy: number; life: number; owner: number }
export interface Pickup {
  id: number; kind: 'h' | 'w' | 'p'; w: WeaponId; pw?: PowerId; x: number; y: number; active: boolean; respawnT: number;
  temp: number; // >0 means dropped weapon that disappears
  mag: number; res: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function weaponIndex(w: WeaponId): number {
  return WEAPON_IDS.indexOf(w);
}

/** Returns the parameter t (0..1) where segment first enters a solid tile, or -1. */
export function segmentWallT(m: GameMap, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len / 6));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (solidAtPx(m, x0 + dx * t, y0 + dy * t)) return t;
  }
  return -1;
}

function segAabbT(x0: number, y0: number, x1: number, y1: number, l: number, t: number, r: number, b: number): number {
  let tmin = 0, tmax = 1;
  const dx = x1 - x0, dy = y1 - y0;
  if (Math.abs(dx) < 1e-9) { if (x0 < l || x0 > r) return -1; }
  else {
    let a = (l - x0) / dx, c = (r - x0) / dx;
    if (a > c) [a, c] = [c, a];
    tmin = Math.max(tmin, a); tmax = Math.min(tmax, c);
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) { if (y0 < t || y0 > b) return -1; }
  else {
    let a = (t - y0) / dy, c = (b - y0) / dy;
    if (a > c) [a, c] = [c, a];
    tmin = Math.max(tmin, a); tmax = Math.min(tmax, c);
    if (tmin > tmax) return -1;
  }
  return tmin;
}

export function shoulder(p: { move: MoveState }): { x: number; y: number } {
  return { x: p.move.x, y: p.move.y - heightOf(p.move) * 0.68 };
}

export class World {
  map: GameMap;
  settings: MatchSettings;
  tick = 0;
  phase: 'playing' | 'ended' = 'playing';
  timeLeft: number;
  players = new Map<number, Player>();
  bullets: Bullet[] = [];
  projs: Proj[] = [];
  pickups: Pickup[] = [];
  events: GameEvent[] = [];
  winner = '';
  rosterDirty = true;
  private nextId = 1;
  private nextEntity = 1;
  // King of the Hill
  zone: { x: number; y: number; r: number } | null = null;
  zoneHolder = -1;
  zoneT = 0;
  hill: [number, number] = [0, 0];
  private hillAcc = 0;
  private zoneIdx = -1;

  get teams(): boolean { return isTeamMode(this.settings.mode); }
  /** KOTH points needed to win (kill limit × 5), 0 = none */
  get hillTarget(): number { return this.settings.killLimit > 0 ? this.settings.killLimit * 5 : 0; }

  constructor(settings: MatchSettings) {
    this.settings = { ...settings, weapons: settings.weapons.length ? [...settings.weapons] : ['pistol'] };
    this.map = getMap(settings.map);
    this.timeLeft = settings.timeLimit > 0 ? settings.timeLimit * 60 : -1;
    for (const s of this.map.healthSpots) this.pickups.push(this.mkPickup('h', 'pistol', s.x, s.y));
    const rows = [...new Set(this.map.weaponSpots.map((s) => s.y))].sort((a, b) => a - b);
    const powerRow = rows.length >= 3 ? rows[Math.floor(rows.length / 2)] : -1;
    for (const s of this.map.weaponSpots) {
      if (s.y === powerRow) {
        const p = this.mkPickup('p', 'pistol', s.x, s.y);
        p.pw = POWER_IDS[Math.floor(Math.random() * POWER_IDS.length)];
        this.pickups.push(p);
        continue;
      }
      const p = this.mkPickup('w', this.randomPickupWeapon(), s.x, s.y);
      this.pickups.push(p);
    }
    if (this.settings.mode === 'koth') this.moveZone();
  }

  private zoneSpots(): { x: number; y: number }[] {
    const spots = [...this.map.weaponSpots, ...this.map.healthSpots].map((s) => ({ x: s.x, y: s.y - 20 }));
    // prefer central spots: the hill should be contested
    const cx = this.map.width / 2;
    return spots.sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx)).slice(0, Math.max(3, Math.ceil(spots.length * 0.6)));
  }

  private moveZone() {
    const spots = this.zoneSpots();
    if (!spots.length) return;
    let i = Math.floor(Math.random() * spots.length);
    if (i === this.zoneIdx && spots.length > 1) i = (i + 1) % spots.length;
    this.zoneIdx = i;
    this.zone = { x: spots[i].x, y: spots[i].y, r: 115 };
    this.zoneT = 60;
    this.events.push({ e: 'zone', k: this.tick, x: Math.round(this.zone.x), y: Math.round(this.zone.y) });
  }

  private stepZone() {
    const z = this.zone;
    if (!z) return;
    const inside = [false, false];
    for (const p of this.players.values()) {
      if (!p.alive || p.team < 0) continue;
      if (Math.hypot(p.move.x - z.x, p.move.y - heightOf(p.move) / 2 - z.y) < z.r) inside[p.team] = true;
    }
    this.zoneHolder = inside[0] && inside[1] ? 2 : inside[0] ? 0 : inside[1] ? 1 : -1;
    this.hillAcc += DT;
    while (this.hillAcc >= 1) {
      this.hillAcc -= 1;
      if (this.zoneHolder === 0 || this.zoneHolder === 1) {
        this.hill[this.zoneHolder]++;
        const t = this.hillTarget;
        if (t && this.hill[this.zoneHolder] >= t) { this.endMatch(); return; }
      }
    }
    this.zoneT -= DT;
    if (this.zoneT <= 0) this.moveZone();
  }

  private mkPickup(kind: 'h' | 'w' | 'p', w: WeaponId, x: number, y: number): Pickup {
    const d = WEAPONS[w];
    return { id: this.nextEntity++, kind, w, x, y, active: true, respawnT: 0, temp: 0, mag: d.mag, res: d.reserve < 0 ? -1 : Math.round(d.reserve / 2) };
  }

  private randomPickupWeapon(): WeaponId {
    const list = this.settings.weapons.filter((w) => w !== 'pistol');
    const pool = list.length ? list : this.settings.weapons;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // ---------------------------------------------------------------- players
  addPlayer(name: string, color: number, bot: BotBrain | null = null, id?: number): Player {
    const pid = id ?? this.nextId++;
    if (pid >= this.nextId) this.nextId = pid + 1;
    const p: Player = {
      id: pid, name, color, team: -1, bot, connected: true,
      move: newMoveState(0, 0), aim: 0, hp: HP_MAX, alive: false, respawnT: 0.5, protT: 0, sinceDamage: 99,
      slots: [null, null], cur: 0, fireCd: 0, reloadT: 0, grenades: START_GRENADES, grenadeCd: 0, meleeCd: 0,
      kills: 0, deaths: 0, lastSeq: 0, lastInput: emptyInput(), firedLatch: false, queue: [], armor: 0, speedT: 0, dmgT: 0,
      skin: 0, st: { fired: 0, hits: 0, dmg: 0, streak: 0, best: 0, hs: 0 },
    };
    if (this.teams) p.team = this.smallerTeam();
    this.players.set(pid, p);
    this.rosterDirty = true;
    return p;
  }

  removePlayer(id: number) {
    if (this.players.delete(id)) this.rosterDirty = true;
  }

  smallerTeam(): number {
    let a = 0, b = 0;
    for (const p of this.players.values()) { if (p.team === 0) a++; else if (p.team === 1) b++; }
    return a <= b ? 0 : 1;
  }

  humanCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, team: p.team, kills: p.kills, deaths: p.deaths, bot: !!p.bot, conn: p.connected, skin: p.skin, st: [p.st.fired, p.st.hits, Math.round(p.st.dmg), p.st.best, p.st.hs] }));
  }

  teamScores(): [number, number] {
    if (this.settings.mode === 'koth') return [this.hill[0], this.hill[1]];
    const s: [number, number] = [0, 0];
    for (const p of this.players.values()) if (p.team === 0 || p.team === 1) s[p.team] += p.kills;
    return s;
  }

  private loadout(p: Player) {
    const allowed = this.settings.weapons;
    const first: WeaponId = allowed.includes('pistol') ? 'pistol' : allowed[0];
    const second: WeaponId | null = allowed.includes('smg') && first !== 'smg' ? 'smg' : null;
    const mk = (w: WeaponId): Slot => ({ w, mag: WEAPONS[w].mag, res: WEAPONS[w].reserve < 0 ? -1 : Math.round(WEAPONS[w].reserve * 0.5) });
    p.slots = [mk(first), second ? mk(second) : null];
    p.cur = 0;
  }

  private spawn(p: Player) {
    const spots = this.map.spawns.filter((s) => p.team < 0 || (p.team === 0 ? s.x < this.map.width / 2 : s.x >= this.map.width / 2));
    const list = spots.length ? spots : this.map.spawns;
    let best = list[0], bestScore = -Infinity;
    for (const s of list) {
      let minD = 4000;
      for (const o of this.players.values()) {
        if (o === p || !o.alive) continue;
        if (p.team >= 0 && o.team === p.team) continue;
        minD = Math.min(minD, Math.hypot(o.move.x - s.x, o.move.y - s.y));
      }
      const score = minD + rand(0, 400);
      if (score > bestScore) { bestScore = score; best = s; }
    }
    p.move = newMoveState(best.x, best.y);
    p.hp = HP_MAX;
    p.alive = true;
    p.protT = SPAWN_PROTECT;
    p.sinceDamage = 99;
    p.grenades = START_GRENADES;
    p.armor = 0; p.speedT = 0; p.dmgT = 0;
    p.fireCd = 0;
    p.reloadT = 0;
    p.aim = best.x < this.map.width / 2 ? 0 : Math.PI;
    this.loadout(p);
    this.events.push({ e: 'spawn', k: this.tick, p: p.id });
  }

  // ---------------------------------------------------------------- input
  queueInput(pid: number, inp: PlayerInput) {
    const p = this.players.get(pid);
    if (!p || inp.seq <= p.lastSeq) return;
    const last = p.queue.length ? p.queue[p.queue.length - 1].seq : p.lastSeq;
    if (inp.seq <= last) return;
    p.queue.push(inp);
    if (p.queue.length > 8) {
      // client is ahead; collapse old inputs but keep their edge presses
      const drop = p.queue.splice(0, p.queue.length - 4);
      let edges = 0;
      for (const d of drop) edges |= d.f & EDGE_MASK;
      p.queue[0] = { ...p.queue[0], f: p.queue[0].f | edges };
    }
  }

  // ---------------------------------------------------------------- step
  step() {
    this.tick++;
    if (this.phase === 'ended') return;

    if (this.timeLeft > 0) {
      this.timeLeft = Math.max(0, this.timeLeft - DT);
      if (this.timeLeft === 0) this.endMatch();
    }

    for (const p of this.players.values()) {
      let inp: PlayerInput;
      if (p.bot) {
        inp = p.bot.think(this, p);
      } else if (p.queue.length) {
        inp = p.queue.shift()!;
        p.lastSeq = inp.seq;
      } else {
        inp = { ...p.lastInput, f: p.lastInput.f & ~EDGE_MASK };
      }
      p.lastInput = inp;
      this.stepPlayer(p, inp);
    }
    this.stepBullets();
    this.stepProjs();
    this.stepPickups();
    if (this.settings.mode === 'koth' && this.phase === 'playing') this.stepZone();
  }

  private stepPlayer(p: Player, inp: PlayerInput) {
    if (!p.alive) {
      if (!p.connected) return;
      p.respawnT -= DT;
      if (p.respawnT <= 0 && this.phase === 'playing') this.spawn(p);
      return;
    }
    p.aim = inp.aim;
    const f = inp.f;
    stepMovement(p.move, { mx: inp.mx, jet: !!(f & IN_JET), down: !!(f & IN_DOWN), speed: p.speedT > 0 ? 1.35 : 1 }, this.map, DT);
    if (p.speedT > 0) p.speedT = Math.max(0, p.speedT - DT);
    if (p.dmgT > 0) p.dmgT = Math.max(0, p.dmgT - DT);

    if (p.protT > 0) p.protT -= DT;
    p.sinceDamage += DT;
    if (p.sinceDamage > REGEN_DELAY && p.hp < HP_MAX) p.hp = Math.min(HP_MAX, p.hp + REGEN_RATE * DT);
    if (p.fireCd > 0) p.fireCd -= DT;
    if (p.grenadeCd > 0) p.grenadeCd -= DT;
    if (p.meleeCd > 0) p.meleeCd -= DT;

    let slot = p.slots[p.cur];
    if (f & IN_SWAP) {
      const other = 1 - p.cur;
      if (p.slots[other]) { p.cur = other; p.reloadT = 0; p.fireCd = Math.max(p.fireCd, 0.25); slot = p.slots[p.cur]; }
    }
    if (f & IN_PICKUP) this.tryPickup(p);
    slot = p.slots[p.cur];

    // reload
    if (slot && p.reloadT > 0) {
      p.reloadT -= DT;
      if (p.reloadT <= 0) {
        const d = WEAPONS[slot.w];
        const need = d.mag - slot.mag;
        const take = slot.res < 0 ? need : Math.min(need, slot.res);
        slot.mag += take;
        if (slot.res >= 0) slot.res -= take;
        p.reloadT = 0;
      }
    } else if (slot && (f & IN_RELOAD) && slot.mag < WEAPONS[slot.w].mag && slot.res !== 0) {
      this.startReload(p, slot);
    }

    // fire
    const fire = !!(f & IN_FIRE);
    if (!fire) p.firedLatch = false;
    if (slot && fire && p.fireCd <= 0 && p.reloadT <= 0) {
      const d = WEAPONS[slot.w];
      if (!d.auto && p.firedLatch) {
        // semi-auto requires release
      } else if (slot.mag > 0) {
        this.fire(p, slot);
        p.firedLatch = true;
      } else if (slot.res !== 0) {
        this.startReload(p, slot);
      } else {
        const other = p.slots[1 - p.cur];
        if (other && (other.mag > 0 || other.res !== 0)) { p.cur = 1 - p.cur; p.fireCd = 0.25; }
      }
    }
    if (slot && slot.mag === 0 && slot.res !== 0 && p.reloadT <= 0 && p.fireCd <= 0) this.startReload(p, slot);

    if ((f & IN_GRENADE) && p.grenades > 0 && p.grenadeCd <= 0) this.throwGrenade(p);
    if ((f & IN_MELEE) && p.meleeCd <= 0) this.melee(p);
  }

  private startReload(p: Player, slot: Slot) {
    p.reloadT = WEAPONS[slot.w].reload;
    this.events.push({ e: 'reload', k: this.tick, p: p.id });
  }

  private fire(p: Player, slot: Slot) {
    const d = WEAPONS[slot.w];
    slot.mag--;
    if (slot.w !== 'rocket') p.st.fired += WEAPONS[slot.w].pellets; else p.st.fired++;
    p.fireCd = 1 / d.rate;
    p.protT = 0;
    const sh = shoulder(p);
    const list: number[][] = [];
    const zoomedSniper = slot.w === 'sniper';
    for (let i = 0; i < d.pellets; i++) {
      const a = p.aim + (Math.random() * 2 - 1) * d.spread * (zoomedSniper ? 1 : 1);
      const cx = Math.cos(a), cy = Math.sin(a);
      const mx = sh.x + Math.cos(p.aim) * 26, my = sh.y + Math.sin(p.aim) * 26;
      if (slot.w === 'rocket') {
        this.projs.push({ id: this.nextEntity++, type: 0, x: mx, y: my, vx: cx * d.speed, vy: cy * d.speed, life: d.life, owner: p.id });
      } else {
        const speed = d.speed * rand(0.92, 1.05);
        const b: Bullet = { id: this.nextEntity++, x: mx, y: my, vx: cx * speed, vy: cy * speed, life: d.life * rand(0.85, 1.1), owner: p.id, w: slot.w, dmg: d.damage };
        // Make sure the muzzle isn't inside a wall the shooter is hugging
        const wt = segmentWallT(this.map, sh.x, sh.y, mx, my);
        if (wt >= 0) { b.x = sh.x; b.y = sh.y; }
        this.bullets.push(b);
        list.push([b.id, Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), +b.life.toFixed(2)]);
      }
    }
    if (d.kick) {
      p.move.vx -= Math.cos(p.aim) * d.kick;
      if (!p.move.onGround) p.move.vy -= Math.sin(p.aim) * d.kick * 0.6;
    }
    this.events.push({ e: 'shot', k: this.tick, o: p.id, w: slot.w, b: list });
  }

  private throwGrenade(p: Player) {
    p.grenades--;
    p.grenadeCd = GRENADE.cooldown;
    p.protT = 0;
    const sh = shoulder(p);
    const cx = Math.cos(p.aim), cy = Math.sin(p.aim);
    let x = sh.x + cx * 14, y = sh.y + cy * 14;
    if (solidAtPx(this.map, x, y)) { x = sh.x; y = sh.y; }
    this.projs.push({ id: this.nextEntity++, type: 1, x, y, vx: cx * GRENADE.speed + p.move.vx * 0.4, vy: cy * GRENADE.speed - 120 + p.move.vy * 0.3, life: GRENADE.fuse, owner: p.id });
    this.events.push({ e: 'throw', k: this.tick, p: p.id });
  }

  private melee(p: Player) {
    p.meleeCd = MELEE.cooldown;
    p.protT = 0;
    this.events.push({ e: 'melee', k: this.tick, p: p.id });
    const sh = shoulder(p);
    const hx = sh.x + Math.cos(p.aim) * 22, hy = sh.y + Math.sin(p.aim) * 22;
    for (const o of this.players.values()) {
      if (o === p || !o.alive) continue;
      const oc = { x: o.move.x, y: o.move.y - heightOf(o.move) / 2 };
      if (Math.hypot(oc.x - hx, oc.y - hy) < MELEE.range && lineOfSight(this.map, sh.x, sh.y, oc.x, oc.y)) {
        const dir = Math.sign(oc.x - p.move.x) || 1;
        this.damage(o, MELEE.damage, p.id, 'melee', dir * MELEE.knock, -160, false);
      }
    }
  }

  private tryPickup(p: Player) {
    const pk = this.nearbyPickup(p);
    if (!pk) return;
    const slotIdx = p.slots[0] && p.slots[1] ? p.cur : p.slots[0] ? 1 : 0;
    const old = p.slots[slotIdx];
    p.slots[slotIdx] = { w: pk.w, mag: pk.mag, res: pk.res };
    p.cur = slotIdx;
    p.reloadT = 0;
    this.consumePickup(pk);
    if (old) this.dropWeapon(p, old);
    this.events.push({ e: 'pick', k: this.tick, p: p.id, w: pk.w });
  }

  nearbyPickup(p: Player): Pickup | null {
    let best: Pickup | null = null, bd = 48;
    const cy = p.move.y - heightOf(p.move) / 2;
    for (const pk of this.pickups) {
      if (!pk.active || pk.kind !== 'w') continue;
      if (p.slots.some((s) => s && s.w === pk.w)) continue;
      const d = Math.hypot(pk.x - p.move.x, pk.y - cy);
      if (d < bd) { bd = d; best = pk; }
    }
    return best;
  }

  private consumePickup(pk: Pickup) {
    if (pk.temp > 0) { pk.active = false; pk.temp = 0; pk.respawnT = -1; return; }
    pk.active = false;
    pk.respawnT = pk.kind === 'h' ? 20 : pk.kind === 'p' ? 25 : 14;
  }

  private dropWeapon(p: Player, s: Slot) {
    if (s.w === 'pistol' || (s.mag === 0 && s.res === 0)) return;
    const pk: Pickup = { id: this.nextEntity++, kind: 'w', w: s.w, x: p.move.x, y: p.move.y - 14, active: true, respawnT: 0, temp: 15, mag: s.mag, res: s.res };
    this.pickups.push(pk);
  }

  private stepPickups() {
    for (const pk of this.pickups) {
      if (pk.temp > 0) {
        pk.temp -= DT;
        // dropped weapons fall to the ground
        if (!solidAtPx(this.map, pk.x, pk.y + 12) && !this.platformAt(pk.x, pk.y + 12)) pk.y += 6;
        if (pk.temp <= 0) { pk.active = false; pk.respawnT = -1; }
      }
      if (!pk.active) {
        if (pk.respawnT > 0) {
          pk.respawnT -= DT;
          if (pk.respawnT <= 0) {
            pk.active = true;
            if (pk.kind === 'p') pk.pw = POWER_IDS[Math.floor(Math.random() * POWER_IDS.length)];
            if (pk.kind === 'w') {
              pk.w = this.randomPickupWeapon();
              const d = WEAPONS[pk.w];
              pk.mag = d.mag; pk.res = d.reserve < 0 ? -1 : Math.round(d.reserve / 2);
            }
          }
        }
        continue;
      }
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const d = Math.hypot(pk.x - p.move.x, pk.y - (p.move.y - 20));
        if (d > 34) continue;
        if (pk.kind === 'p' && pk.pw) {
          if (pk.pw === 'shield') p.armor = SHIELD_ARMOR;
          else if (pk.pw === 'speed') p.speedT = POWERS.speed.time;
          else p.dmgT = POWERS.damage.time;
          this.consumePickup(pk);
          this.events.push({ e: 'pick', k: this.tick, p: p.id, w: pk.pw });
          break;
        }
        if (pk.kind === 'h') {
          if (p.hp < HP_MAX) {
            p.hp = Math.min(HP_MAX, p.hp + 60);
            if (p.grenades < MAX_GRENADES) p.grenades++;
            this.consumePickup(pk);
            this.events.push({ e: 'pick', k: this.tick, p: p.id, w: 'health' });
            break;
          }
        } else {
          // walking over a weapon you already carry gives its ammo
          const s = p.slots.find((x) => x && x.w === pk.w);
          if (s && s.res >= 0) {
            s.res += pk.mag + Math.max(0, pk.res);
            this.consumePickup(pk);
            this.events.push({ e: 'pick', k: this.tick, p: p.id, w: 'ammo' });
            break;
          }
        }
      }
    }
    if (this.pickups.length > 40) this.pickups = this.pickups.filter((pk) => pk.active || pk.respawnT > 0);
  }

  private platformAt(x: number, y: number): boolean {
    const c = Math.floor(x / TILE), r = Math.floor(y / TILE);
    return this.map.tiles[r * this.map.cols + c] === 2;
  }

  // ---------------------------------------------------------------- bullets & projectiles
  private stepBullets() {
    const keep: Bullet[] = [];
    for (const b of this.bullets) {
      const x1 = b.x + b.vx * DT, y1 = b.y + b.vy * DT;
      let bestT = segmentWallT(this.map, b.x, b.y, x1, y1);
      let hitP: Player | null = null;
      let head = false;
      for (const p of this.players.values()) {
        if (!p.alive || p.id === b.owner) continue;
        const h = heightOf(p.move);
        const t = segAabbT(b.x, b.y, x1, y1, p.move.x - PW / 2 - 2, p.move.y - h - 2, p.move.x + PW / 2 + 2, p.move.y);
        if (t >= 0 && (bestT < 0 || t < bestT)) {
          bestT = t; hitP = p;
          head = b.y + (y1 - b.y) * t < p.move.y - h + 13;
        }
      }
      if (hitP) {
        const hx = b.x + (x1 - b.x) * bestT, hy = b.y + (y1 - b.y) * bestT;
        this.events.push({ e: 'bx', k: this.tick, id: b.id, x: Math.round(hx), y: Math.round(hy) });
        const speed = Math.hypot(b.vx, b.vy) || 1;
        const kb = b.w === 'sniper' ? 260 : b.w === 'shotgun' ? 70 : 40;
        this.damage(hitP, b.dmg * (head ? HEADSHOT_MULT : 1), b.owner, b.w, (b.vx / speed) * kb, (b.vy / speed) * kb * 0.5, head);
        continue;
      }
      if (bestT >= 0) continue; // wall
      b.x = x1; b.y = y1; b.life -= DT;
      if (b.life > 0) keep.push(b);
    }
    this.bullets = keep;
  }

  private stepProjs() {
    const keep: Proj[] = [];
    for (const pr of this.projs) {
      pr.life -= DT;
      if (pr.type === 0) {
        const x1 = pr.x + pr.vx * DT, y1 = pr.y + pr.vy * DT;
        const wt = segmentWallT(this.map, pr.x, pr.y, x1, y1);
        let hit = wt >= 0 ? wt : 2;
        for (const p of this.players.values()) {
          if (!p.alive || (p.id === pr.owner && pr.life > WEAPONS.rocket.life - 0.25)) continue;
          const h = heightOf(p.move);
          const t = segAabbT(pr.x, pr.y, x1, y1, p.move.x - PW / 2 - 6, p.move.y - h - 6, p.move.x + PW / 2 + 6, p.move.y + 4);
          if (t >= 0 && t < hit) hit = t;
        }
        if (hit <= 1) {
          const ex = pr.x + (x1 - pr.x) * hit - Math.sign(pr.vx) * 2, ey = pr.y + (y1 - pr.y) * hit - Math.sign(pr.vy) * 2;
          this.explode(ex, ey, WEAPONS.rocket.damage, ROCKET_SPLASH.radius, ROCKET_SPLASH.knock, pr.owner, 'rocket');
          continue;
        }
        pr.x = x1; pr.y = y1;
        if (pr.life <= 0) { this.explode(pr.x, pr.y, WEAPONS.rocket.damage, ROCKET_SPLASH.radius, ROCKET_SPLASH.knock, pr.owner, 'rocket'); continue; }
      } else {
        pr.vy = Math.min(900, pr.vy + 1100 * DT);
        const nx = pr.x + pr.vx * DT;
        if (solidAtPx(this.map, nx, pr.y)) { pr.vx *= -0.45; } else pr.x = nx;
        const ny = pr.y + pr.vy * DT;
        if (solidAtPx(this.map, pr.x, ny) || (pr.vy > 0 && this.platformAt(pr.x, ny) && !this.platformAt(pr.x, pr.y))) {
          pr.vy *= -0.42; pr.vx *= 0.75;
          if (Math.abs(pr.vy) < 40) pr.vy = 0;
        } else pr.y = ny;
        if (pr.life <= 0) { this.explode(pr.x, pr.y, GRENADE.damage, GRENADE.radius, GRENADE.knock, pr.owner, 'grenade'); continue; }
      }
      keep.push(pr);
    }
    this.projs = keep;
  }

  private explode(x: number, y: number, dmg: number, radius: number, knock: number, owner: number, w: string) {
    this.events.push({ e: 'boom', k: this.tick, x: Math.round(x), y: Math.round(y), r: radius });
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const cx = p.move.x, cy = p.move.y - heightOf(p.move) / 2;
      const d = Math.max(0, Math.hypot(cx - x, cy - y) - 12);
      if (d > radius) continue;
      let f = 1 - d / radius;
      if (!lineOfSight(this.map, x, y, cx, cy)) f *= 0.3;
      const dirx = (cx - x) / (d + 12 || 1), diry = (cy - y) / (d + 12 || 1) - 0.4;
      this.damage(p, dmg * (0.25 + 0.75 * f), owner, w, dirx * knock * f, diry * knock * f, false);
    }
  }

  damage(v: Player, amount: number, attackerId: number, w: string, kx: number, ky: number, hs: boolean) {
    if (!v.alive || this.phase !== 'playing') return;
    if (v.protT > 0) return;
    const a = this.players.get(attackerId);
    const self = attackerId === v.id;
    if (!self && a && this.teams && a.team === v.team && !this.settings.friendlyFire) return;
    if (a && a.dmgT > 0 && !self) amount *= 2;
    if (self) amount *= 0.5;
    const total = amount;
    if (v.armor > 0) { const ab = Math.min(v.armor, amount * 0.8); v.armor -= ab; amount -= ab; }
    v.hp -= amount;
    if (a && !self && (!this.teams || a.team !== v.team)) {
      a.st.dmg += Math.min(total, v.hp + amount);
      if (w !== 'grenade' && w !== 'melee') a.st.hits++;
      if (hs) a.st.hs++;
    }
    v.sinceDamage = 0;
    v.move.vx += kx;
    v.move.vy += ky;
    if (ky < -50) v.move.onGround = false;
    this.events.push({ e: 'hurt', k: this.tick, v: v.id, a: attackerId, d: Math.round(total), x: Math.round(v.move.x), y: Math.round(v.move.y - 30), hs });
    if (v.hp <= 0) this.kill(v, a ?? null, w, hs);
  }

  private kill(v: Player, a: Player | null, w: string, hs: boolean) {
    v.hp = 0;
    v.alive = false;
    v.respawnT = this.settings.respawnTime;
    v.deaths++;
    v.st.streak = 0;
    if (a && a !== v && (!this.teams || a.team !== v.team)) { a.st.streak++; a.st.best = Math.max(a.st.best, a.st.streak); }
    const s = v.slots[v.cur];
    if (s) this.dropWeapon(v, s);
    if (a && a !== v) {
      if (this.teams && a.team === v.team) a.kills--;
      else a.kills++;
    } else v.kills--;
    this.events.push({ e: 'kill', k: this.tick, a: a ? a.id : v.id, v: v.id, w, hs });
    this.rosterDirty = true;
    this.checkLimit();
  }

  private checkLimit() {
    const lim = this.settings.killLimit;
    if (lim <= 0 || this.settings.mode === 'koth') return;
    if (this.settings.mode === 'tdm') {
      const ts = this.teamScores();
      if (ts[0] >= lim || ts[1] >= lim) this.endMatch();
    } else {
      for (const p of this.players.values()) if (p.kills >= lim) { this.endMatch(); return; }
    }
  }

  endMatch() {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    if (this.teams) {
      const [a, b] = this.teamScores();
      this.winner = a === b ? 'Draw' : a > b ? 'Red team wins' : 'Blue team wins';
    } else {
      const best = [...this.players.values()].sort((x, y) => y.kills - x.kills || x.deaths - y.deaths)[0];
      this.winner = best ? `${best.name} wins` : 'Match over';
    }
    this.events.push({ e: 'end', k: this.tick, winner: this.winner });
    this.rosterDirty = true;
  }

  // ---------------------------------------------------------------- snapshots
  snapshotCommon(): Omit<Snapshot, 'a' | 'me'> {
    const P: SnapPlayer[] = [];
    for (const p of this.players.values()) {
      if (!p.connected && !p.alive) continue;
      const m = p.move;
      let fl = 0;
      if (p.alive) fl |= SF_ALIVE;
      if (m.crouch) fl |= SF_CROUCH;
      if (m.jetting) fl |= SF_JET;
      if (m.onGround) fl |= SF_GROUND;
      if (p.protT > 0) fl |= SF_PROT;
      if (p.reloadT > 0) fl |= SF_RELOAD;
      if (p.armor > 0) fl |= SF_SHIELD;
      if (p.speedT > 0) fl |= SF_SPEED;
      if (p.dmgT > 0) fl |= SF_DMG;
      const s = p.slots[p.cur];
      P.push([p.id, Math.round(m.x * 10) / 10, Math.round(m.y * 10) / 10, Math.round(p.aim * 100), fl, Math.ceil(p.hp), s ? weaponIndex(s.w) : -1, Math.round(m.vx)]);
    }
    const R = this.projs.map((pr) => [pr.id, pr.type, Math.round(pr.x), Math.round(pr.y), Math.round(Math.atan2(pr.vy, pr.vx) * 100)]);
    const K: number[][] = [];
    for (const pk of this.pickups) if (pk.active) K.push([pk.id, pk.kind === 'h' ? 0 : pk.kind === 'p' ? 100 + POWER_IDS.indexOf(pk.pw!) : weaponIndex(pk.w) + 1, Math.round(pk.x), Math.round(pk.y)]);
    return { t: 's', k: this.tick, tl: Math.ceil(this.timeLeft), ph: this.phase === 'playing' ? 0 : 1, P, R, K, ts: this.teamScores(),
      ...(this.zone ? { z: [Math.round(this.zone.x), Math.round(this.zone.y), this.zone.r, this.zoneHolder, Math.ceil(this.zoneT)] as [number, number, number, number, number] } : {}) };
  }

  snapshotMe(pid: number): SnapMe | undefined {
    const p = this.players.get(pid);
    if (!p) return undefined;
    const m = p.move;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const near = p.alive ? this.nearbyPickup(p) : null;
    const slot = p.slots[p.cur];
    return {
      x: r2(m.x), y: r2(m.y), vx: r2(m.vx), vy: r2(m.vy), f: r2(m.fuel), g: m.onGround ? 1 : 0, c: m.crouch ? 1 : 0, d: r2(m.dropT), fd: r2(m.fuelDelay),
      s: p.slots.map((s) => (s ? [weaponIndex(s.w), s.mag, s.res] as [number, number, number] : 0)),
      cur: p.cur, gr: p.grenades,
      rl: p.reloadT > 0 && slot ? r2(1 - p.reloadT / WEAPONS[slot.w].reload) : 0,
      rs: p.alive ? 0 : Math.max(0, r2(p.respawnT)), hp: Math.ceil(p.hp), alive: p.alive ? 1 : 0,
      near: near ? weaponIndex(near.w) + 1 : 0,
      ar: Math.ceil(p.armor), sp: r2(p.speedT), dm: r2(p.dmgT),
    };
  }
}

export const TICKS_PER_SEC = TICK_RATE;
export { PH };
