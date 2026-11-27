import { IN_DOWN, IN_FIRE, IN_GRENADE, IN_JET, IN_MELEE, IN_PICKUP, IN_RELOAD, IN_SWAP } from '../sim/types.ts';
import { controls } from '../settings.ts';
import type { TouchButton, TouchControls } from '../ui/touch.ts';

export interface SampledInput { mx: number; aim: number; f: number }

/** Merges keyboard/mouse and touch input into the per-tick input the simulation consumes. */
export class InputManager {
  keys = new Set<string>();
  mouse = { x: 0, y: 0, down: false, seen: false };
  edges = 0;
  zoom = false;
  aim = 0;
  touch: TouchControls | null = null;
  onScoreboard: ((show: boolean) => void) | null = null;
  onPause: (() => void) | null = null;
  enabled = true;
  private cleanup: (() => void)[] = [];

  attach(canvasParent: HTMLElement) {
    const on = <K extends keyof WindowEventMap>(el: Window | HTMLElement, ev: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(ev, fn as EventListener, opts);
      this.cleanup.push(() => el.removeEventListener(ev, fn as EventListener, opts));
    };
    on(window, 'keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.code;
      if (k === 'Tab') { e.preventDefault(); this.onScoreboard?.(true); return; }
      if (k === 'Escape') { this.onPause?.(); return; }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
      if (!this.enabled) return;
      if (!e.repeat) {
        if (k === 'KeyG') this.edges |= IN_GRENADE;
        if (k === 'KeyQ') this.edges |= IN_SWAP;
        if (k === 'KeyE') this.edges |= IN_PICKUP;
        if (k === 'KeyF' || k === 'KeyV') this.edges |= IN_MELEE;
        if (k === 'KeyR') this.edges |= IN_RELOAD;
        if (k === 'KeyZ') this.zoom = !this.zoom;
      }
      this.keys.add(k);
    });
    on(window, 'keyup', (e) => {
      if (e.code === 'Tab') this.onScoreboard?.(false);
      this.keys.delete(e.code);
    });
    on(window, 'blur', () => { this.keys.clear(); this.mouse.down = false; });
    on(canvasParent, 'mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.seen = true; });
    on(canvasParent, 'mousedown', (e) => {
      this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.seen = true;
      if (e.button === 0) this.mouse.down = true;
      if (e.button === 2) this.zoom = !this.zoom;
    });
    on(window, 'mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    on(canvasParent, 'contextmenu', (e) => e.preventDefault());
    on(canvasParent, 'wheel', (e) => { this.edges |= IN_SWAP; e.preventDefault(); }, { passive: false });
  }

  bindTouch(t: TouchControls) {
    this.touch = t;
    t.onButton = (b: TouchButton) => {
      if (!this.enabled) return;
      if (b === 'grenade') this.edges |= IN_GRENADE;
      else if (b === 'swap') this.edges |= IN_SWAP;
      else if (b === 'pickup') this.edges |= IN_PICKUP;
      else if (b === 'melee') this.edges |= IN_MELEE;
      else if (b === 'reload') this.edges |= IN_RELOAD;
      else if (b === 'zoom') { this.zoom = !this.zoom; t.setZoomed(this.zoom); }
    };
  }

  /**
   * @param mouseAim function returning the aim angle for the current mouse position (or null if unknown)
   * @param dt seconds since last sample
   */
  sample(mouseAim: () => number | null, dt: number): SampledInput {
    let mx = 0, f = 0;
    if (!this.enabled) { this.edges = 0; return { mx: 0, aim: this.aim, f: 0 }; }
    const k = this.keys;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
    if (k.has('KeyW') || k.has('Space') || k.has('ArrowUp')) f |= IN_JET;
    if (k.has('KeyS') || k.has('ArrowDown') || k.has('ControlLeft')) f |= IN_DOWN;
    if (this.mouse.down) f |= IN_FIRE;
    if (this.mouse.seen) {
      const a = mouseAim();
      if (a !== null) this.aim = a;
    }
    const t = this.touch;
    if (t) {
      const m = t.move;
      if (Math.abs(m.x) > 0.18) mx = Math.max(-1, Math.min(1, (m.x - Math.sign(m.x) * 0.18) / 0.62));
      if (m.y < -0.42) f |= IN_JET;
      if (m.y > 0.62 && Math.abs(m.x) < 0.7) f |= IN_DOWN;
      if (t.aim.active) {
        const mag = Math.hypot(t.aim.x, t.aim.y);
        if (mag > 0.15) {
          const target = Math.atan2(t.aim.y, t.aim.x);
          let d = target - this.aim;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          const rate = 1 - Math.exp(-dt * 25 * controls.aimSens);
          this.aim += d * rate;
        }
        if (mag >= controls.fireThreshold) f |= IN_FIRE;
      } else if (Math.abs(mx) > 0.3 && !this.mouse.seen) {
        // face the way we walk when not aiming
        const target = mx > 0 ? 0 : Math.PI;
        if (Math.cos(this.aim) * mx < 0) this.aim = target;
      }
    }
    while (this.aim > Math.PI) this.aim -= Math.PI * 2;
    while (this.aim < -Math.PI) this.aim += Math.PI * 2;
    f |= this.edges;
    this.edges = 0;
    return { mx, aim: this.aim, f };
  }

  detach() {
    this.cleanup.forEach((c) => c());
    this.cleanup = [];
    this.keys.clear();
    this.mouse.down = false;
  }
}
