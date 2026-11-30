import {
  AIR_ACCEL, CROUCH_SPEED, FUEL_DRAIN, FUEL_MAX, FUEL_REGEN, FUEL_REGEN_DELAY, GRAVITY, GROUND_ACCEL,
  JET_ACCEL, JET_MAX_UP, JUMP_VEL, MAX_FALL, PH, PH_CROUCH, PW, RUN_SPEED, TILE,
} from './constants.ts';
import { type GameMap, T_PLAT, T_SOLID, tileAt } from './maps.ts';

/** Everything the client needs to predict its own movement. */
export interface MoveState {
  x: number; // centre
  y: number; // feet
  vx: number;
  vy: number;
  fuel: number;
  onGround: boolean;
  crouch: boolean;
  jetting: boolean;
  fuelDelay: number;
  dropT: number;
}

export interface MoveInput {
  mx: number; // -1..1
  jet: boolean;
  down: boolean;
  speed?: number; // speed power-up multiplier
}

export function newMoveState(x: number, y: number): MoveState {
  return { x, y, vx: 0, vy: 0, fuel: FUEL_MAX, onGround: false, crouch: false, jetting: false, fuelDelay: 0, dropT: 0 };
}

export function copyMove(s: MoveState): MoveState {
  return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, fuel: s.fuel, onGround: s.onGround, crouch: s.crouch, jetting: s.jetting, fuelDelay: s.fuelDelay, dropT: s.dropT };
}

export function heightOf(s: MoveState): number {
  return s.crouch ? PH_CROUCH : PH;
}

function boxHitsSolid(m: GameMap, x: number, top: number, bottom: number): boolean {
  const c0 = Math.floor((x - PW / 2) / TILE);
  const c1 = Math.floor((x + PW / 2 - 0.001) / TILE);
  const r0 = Math.floor(top / TILE);
  const r1 = Math.floor((bottom - 0.001) / TILE);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (tileAt(m, c, r) === T_SOLID) return true;
  return false;
}

function standingOn(m: GameMap, s: MoveState): number {
  const r = Math.floor((s.y + 0.5) / TILE);
  if (Math.abs(s.y - r * TILE) > 0.6) return 0;
  const c0 = Math.floor((s.x - PW / 2) / TILE);
  const c1 = Math.floor((s.x + PW / 2 - 0.001) / TILE);
  let res = 0;
  for (let c = c0; c <= c1; c++) {
    const t = tileAt(m, c, r);
    if (t === T_SOLID) return T_SOLID;
    if (t === T_PLAT) res = T_PLAT;
  }
  return res;
}

export function stepMovement(s: MoveState, inp: MoveInput, m: GameMap, dt: number, canAct = true): void {
  const mx = canAct ? Math.max(-1, Math.min(1, inp.mx)) : 0;
  const under = s.onGround ? standingOn(m, s) : 0;

  // drop through one-way platforms
  if (canAct && inp.down && under === T_PLAT) {
    s.dropT = 0.25;
    s.onGround = false;
  }
  if (s.dropT > 0) s.dropT -= dt;

  // crouch
  const wantCrouch = canAct && inp.down && s.onGround && under !== T_PLAT;
  if (wantCrouch) s.crouch = true;
  else if (s.crouch && !boxHitsSolid(m, s.x, s.y - PH, s.y - PH_CROUCH + 1)) s.crouch = false;

  // horizontal
  const maxSpeed = (s.crouch ? CROUCH_SPEED : RUN_SPEED) * (inp.speed ?? 1);
  const target = mx * maxSpeed;
  const accel = s.onGround ? GROUND_ACCEL : AIR_ACCEL;
  if (s.vx < target) s.vx = Math.min(target, s.vx + accel * dt);
  else if (s.vx > target) s.vx = Math.max(target, s.vx - accel * dt);

  // jetpack / jump
  s.jetting = false;
  if (canAct && inp.jet && s.fuel > 0 && !s.crouch) {
    if (s.onGround) {
      s.vy = -JUMP_VEL;
      s.onGround = false;
    } else {
      s.vy -= JET_ACCEL * dt;
      if (s.vy < -JET_MAX_UP) s.vy = -JET_MAX_UP;
    }
    s.jetting = true;
    s.fuel = Math.max(0, s.fuel - FUEL_DRAIN * dt / (inp.speed ?? 1));
    s.fuelDelay = FUEL_REGEN_DELAY;
  }
  s.vy = Math.min(MAX_FALL, s.vy + GRAVITY * dt);

  // integrate in two sub-steps
  const sub = 2;
  const h = heightOf(s);
  for (let i = 0; i < sub; i++) {
    const sdt = dt / sub;
    // X axis
    const nx = s.x + s.vx * sdt;
    if (boxHitsSolid(m, nx, s.y - h, s.y)) {
      if (s.vx > 0) s.x = Math.floor((nx + PW / 2) / TILE) * TILE - PW / 2 - 0.01;
      else if (s.vx < 0) s.x = (Math.floor((nx - PW / 2) / TILE) + 1) * TILE + PW / 2 + 0.01;
      s.vx = 0;
    } else s.x = nx;

    // Y axis
    const ny = s.y + s.vy * sdt;
    if (s.vy > 0) {
      const rOld = Math.floor((s.y - 0.001) / TILE);
      const rNew = Math.floor((ny - 0.001) / TILE);
      let landed = false;
      for (let r = rOld + 1; r <= rNew && !landed; r++) {
        const c0 = Math.floor((s.x - PW / 2) / TILE);
        const c1 = Math.floor((s.x + PW / 2 - 0.001) / TILE);
        for (let c = c0; c <= c1; c++) {
          const t = tileAt(m, c, r);
          if (t === T_SOLID || (t === T_PLAT && s.dropT <= 0)) {
            s.y = r * TILE;
            s.vy = 0;
            landed = true;
            break;
          }
        }
      }
      if (!landed) s.y = ny;
    } else if (s.vy < 0) {
      if (boxHitsSolid(m, s.x, ny - h, ny)) {
        const r = Math.floor((ny - h) / TILE);
        s.y = (r + 1) * TILE + h + 0.01;
        s.vy = 0;
      } else s.y = ny;
    }
  }

  s.onGround = s.vy >= 0 && standingOn(m, s) !== 0 && !(s.dropT > 0 && standingOn(m, s) === T_PLAT);
  if (s.onGround) s.vy = 0;

  // fuel regen
  if (s.fuelDelay > 0) s.fuelDelay -= dt;
  else if (s.onGround && !s.jetting) s.fuel = Math.min(FUEL_MAX, s.fuel + FUEL_REGEN * dt);

  // safety: never leave the map
  const maxX = m.width - TILE - PW / 2;
  if (s.x < TILE + PW / 2) s.x = TILE + PW / 2;
  if (s.x > maxX) s.x = maxX;
  if (s.y > m.height - TILE) { s.y = m.height - TILE; s.vy = 0; }
  if (s.y < TILE + h) { s.y = TILE + h; if (s.vy < 0) s.vy = 0; }
}
