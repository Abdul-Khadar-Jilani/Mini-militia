import type { WeaponId } from './weapons.ts';

export type Mode = 'ffa' | 'tdm' | 'koth';
export const isTeamMode = (m: Mode | string | undefined) => m === 'tdm' || m === 'koth';
export const MODE_NAMES: Record<string, string> = { ffa: 'Free-for-all', tdm: 'Team deathmatch', koth: 'King of the Hill' };
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface MatchSettings {
  mode: Mode;
  map: string;
  timeLimit: number; // minutes, 0 = none
  killLimit: number; // 0 = none
  maxPlayers: number;
  bots: number;
  botDifficulty: Difficulty;
  weapons: WeaponId[];
  friendlyFire: boolean;
  respawnTime: number; // seconds
}

export const DEFAULT_SETTINGS: MatchSettings = {
  mode: 'ffa',
  map: 'quarry',
  timeLimit: 5,
  killLimit: 20,
  maxPlayers: 6,
  bots: 3,
  botDifficulty: 'medium',
  weapons: ['pistol', 'smg', 'shotgun', 'sniper', 'rocket', 'flamer', 'laser'],
  friendlyFire: false,
  respawnTime: 3,
};

// input flag bits
export const IN_JET = 1;
export const IN_DOWN = 2;
export const IN_FIRE = 4;
export const IN_GRENADE = 8; // edge
export const IN_SWAP = 16; // edge
export const IN_PICKUP = 32; // edge
export const IN_MELEE = 64; // edge
export const IN_RELOAD = 128; // edge
export const EDGE_MASK = IN_GRENADE | IN_SWAP | IN_PICKUP | IN_MELEE | IN_RELOAD;

export interface PlayerInput {
  seq: number;
  mx: number; // -1..1
  aim: number; // radians
  f: number; // flags
}

export const emptyInput = (seq = 0): PlayerInput => ({ seq, mx: 0, aim: 0, f: 0 });

export interface RosterEntry {
  id: number;
  name: string;
  color: number;
  team: number; // -1 for ffa
  kills: number;
  deaths: number;
  bot: boolean;
  conn: boolean; // connected
  skin?: number; // helmet style
  st?: number[]; // stats: [pellets fired, hits, damage dealt, best streak, headshots]
}

export type GameEvent =
  | { e: 'shot'; k: number; o: number; w: WeaponId; b: number[][] } // b: [id,x,y,vx,vy]
  | { e: 'bx'; k: number; id: number; x: number; y: number }
  | { e: 'boom'; k: number; x: number; y: number; r: number }
  | { e: 'kill'; k: number; a: number; v: number; w: string; hs: boolean }
  | { e: 'hurt'; k: number; v: number; a: number; d: number; x: number; y: number; hs?: boolean }
  | { e: 'pick'; k: number; p: number; w: string }
  | { e: 'melee'; k: number; p: number }
  | { e: 'throw'; k: number; p: number }
  | { e: 'spawn'; k: number; p: number }
  | { e: 'reload'; k: number; p: number }
  | { e: 'zone'; k: number; x: number; y: number }
  | { e: 'end'; k: number; winner: string };

/** snapshot player tuple: [id, x, y, aim*100, flags, hp, weaponIndex, vx] */
export type SnapPlayer = [number, number, number, number, number, number, number, number];
export const SF_ALIVE = 1, SF_CROUCH = 2, SF_JET = 4, SF_GROUND = 8, SF_PROT = 16, SF_RELOAD = 32, SF_SHIELD = 64, SF_SPEED = 128, SF_DMG = 256;

export interface SnapMe {
  x: number; y: number; vx: number; vy: number; f: number; g: number; c: number; d: number; fd: number;
  s: ([number, number, number] | 0)[]; // slots: [weaponIndex, mag, reserve]
  cur: number;
  gr: number;
  rl: number; // reload progress 0..1 (0 = not reloading)
  rs: number; // respawn seconds left
  hp: number;
  alive: number;
  near: number; // weapon index of nearby pickup +1 (0 = none)
  ar?: number; // shield armor
  sp?: number; // speed boost seconds left
  dm?: number; // double damage seconds left
}

export interface Snapshot {
  t: 's';
  k: number; // tick
  a: number; // ack input seq
  tl: number; // time left seconds (-1 none)
  ph: number; // 0 playing, 1 ended
  P: SnapPlayer[];
  R: number[][]; // projectiles [id, type(0 rocket,1 grenade), x, y, rot]
  K: number[][]; // pickups [id, type(0 health, 1+ weapon index+1, 100+ power index), x, y]
  ts: [number, number]; // team scores (kills, or hill points in King of the Hill)
  z?: [number, number, number, number, number]; // hill zone: x, y, radius, holder (-1 none, 0/1 team, 2 contested), seconds until it moves
  me?: SnapMe;
}
