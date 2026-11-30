import { DEFAULT_SETTINGS, type MatchSettings } from './sim/types.ts';
import { WEAPON_IDS } from './sim/weapons.ts';
import { MAP_DEFS } from './sim/maps.ts';

export const PLAYER_COLORS = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0xe67e22, 0x1abc9c, 0xff6fb5, 0xecf0f1, 0x8d6e63];

export interface Profile { name: string; color: number; cid: string; skin: number }
export interface ControlSettings {
  size: number; // touch control scale 0.7..1.5
  opacity: number; // 0.15..1
  aimSens: number; // 0.3..2 touch aim responsiveness
  fireThreshold: number; // 0.3..0.95
  quality: number; // render scale 0.6..2
  volume: number; // 0..1
  touch: 'auto' | 'on' | 'off';
  showFps: boolean;
}

const DEFAULT_CONTROLS: ControlSettings = { size: 1, opacity: 0.55, aimSens: 1, fireThreshold: 0.6, quality: 1.25, volume: 0.7, touch: 'auto', showFps: false };

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return { ...fallback, ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return { ...fallback };
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ }
}

const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const profile: Profile = load('js.profile', { name: 'Player' + Math.floor(Math.random() * 900 + 100), color: PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)], cid: randomId(), skin: 0 });
if (!(profile.skin >= 0 && profile.skin < 6)) profile.skin = 0;
export const controls: ControlSettings = load('js.controls', DEFAULT_CONTROLS);
export const hostSettings: MatchSettings = sanitizeSettings(load('js.host', DEFAULT_SETTINGS));
// v2 added the flamer and laser: enable them once for people with saved settings
try {
  if (localStorage.getItem('js.host.v') !== '2') {
    for (const w of ['flamer', 'laser'] as const) if (!hostSettings.weapons.includes(w)) hostSettings.weapons.push(w);
    localStorage.setItem('js.host.v', '2');
  }
} catch { /* */ }

export const room: { name: string; password: string } = load('js.room', { name: '', password: '' });
export function saveRoom() { save('js.room', room); }

export function saveProfile() { save('js.profile', profile); }
export function saveControls() { save('js.controls', controls); }
export function saveHostSettings() { save('js.host', hostSettings); }

export function sanitizeSettings(s: MatchSettings): MatchSettings {
  const clamp = (n: number, a: number, b: number, d: number) => (Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d);
  const r: MatchSettings = {
    mode: s.mode === 'tdm' || s.mode === 'koth' ? s.mode : 'ffa',
    map: MAP_DEFS.some((m) => m.id === s.map) ? s.map : MAP_DEFS[0].id,
    timeLimit: clamp(+s.timeLimit, 0, 60, 5),
    killLimit: clamp(+s.killLimit, 0, 200, 20),
    maxPlayers: clamp(+s.maxPlayers, 2, 6, 6),
    bots: clamp(+s.bots, 0, 5, 3),
    botDifficulty: ['easy', 'medium', 'hard'].includes(s.botDifficulty) ? s.botDifficulty : 'medium',
    weapons: Array.isArray(s.weapons) ? s.weapons.filter((w) => WEAPON_IDS.includes(w)) : [...WEAPON_IDS],
    friendlyFire: !!s.friendlyFire,
    respawnTime: clamp(+s.respawnTime, 1, 15, 3),
  };
  if (!r.weapons.length) r.weapons = ['pistol'];
  return r;
}

export const isTouchDevice = () => controls.touch === 'on' || (controls.touch === 'auto' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) && matchMedia('(pointer: coarse)').matches);

export const colorHex = (c: number) => '#' + c.toString(16).padStart(6, '0');
