export type WeaponId = 'pistol' | 'smg' | 'shotgun' | 'sniper' | 'rocket' | 'flamer' | 'laser';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  rate: number; // shots per second
  mag: number;
  reserve: number; // -1 = infinite
  reload: number; // seconds
  speed: number; // projectile speed px/s
  spread: number; // radians (half-angle)
  pellets: number;
  life: number; // seconds
  auto: boolean;
  kick: number; // recoil impulse on shooter
  zoom: number; // extra view factor when zoomed
  color: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: { id: 'pistol', name: 'Pistol', damage: 19, rate: 3.6, mag: 12, reserve: -1, reload: 1.1, speed: 1500, spread: 0.035, pellets: 1, life: 0.55, auto: true, kick: 0, zoom: 1.15, color: 0xffe28a },
  smg: { id: 'smg', name: 'SMG', damage: 11, rate: 11, mag: 30, reserve: 120, reload: 1.5, speed: 1500, spread: 0.09, pellets: 1, life: 0.5, auto: true, kick: 8, zoom: 1.15, color: 0xffd060 },
  shotgun: { id: 'shotgun', name: 'Shotgun', damage: 11, rate: 1.15, mag: 6, reserve: 24, reload: 2.0, speed: 1300, spread: 0.2, pellets: 8, life: 0.3, auto: true, kick: 140, zoom: 1.1, color: 0xffb070 },
  sniper: { id: 'sniper', name: 'Sniper', damage: 92, rate: 0.85, mag: 5, reserve: 15, reload: 2.2, speed: 2800, spread: 0.006, pellets: 1, life: 0.7, auto: false, kick: 60, zoom: 1.9, color: 0xc0f0ff },
  flamer: { id: 'flamer', name: 'Flamer', damage: 5, rate: 18, mag: 90, reserve: 180, reload: 2.2, speed: 560, spread: 0.16, pellets: 2, life: 0.36, auto: true, kick: 0, zoom: 1.05, color: 0xff8a2a },
  laser: { id: 'laser', name: 'Laser', damage: 36, rate: 2.4, mag: 10, reserve: 30, reload: 1.8, speed: 6000, spread: 0.004, pellets: 1, life: 0.24, auto: false, kick: 30, zoom: 1.6, color: 0x7af7ff },
  rocket: { id: 'rocket', name: 'Rockets', damage: 105, rate: 0.75, mag: 1, reserve: 5, reload: 1.4, speed: 640, spread: 0.01, pellets: 1, life: 3, auto: false, kick: 120, zoom: 1.35, color: 0xff7040 },
};

export const WEAPON_IDS: WeaponId[] = ['pistol', 'smg', 'shotgun', 'sniper', 'rocket', 'flamer', 'laser'];

export type PowerId = 'shield' | 'speed' | 'damage';
export const POWER_IDS: PowerId[] = ['shield', 'speed', 'damage'];
export const POWERS: Record<PowerId, { name: string; icon: string; color: number; time: number }> = {
  shield: { name: 'Shield', icon: '🛡', color: 0x5ad1ff, time: 0 },
  speed: { name: 'Speed', icon: '⚡', color: 0xffe14a, time: 12 },
  damage: { name: 'Double damage', icon: '💢', color: 0xff4b6e, time: 12 },
};
export const SHIELD_ARMOR = 60;

export const MELEE = { damage: 55, range: 46, cooldown: 0.55, knock: 320 };
export const GRENADE = { fuse: 2.1, speed: 620, damage: 110, radius: 125, knock: 520, cooldown: 0.6 };
export const ROCKET_SPLASH = { radius: 110, knock: 560 };
export const HEADSHOT_MULT = 1.4;
