import { controls } from '../settings.ts';

interface Stick { id: number; ox: number; oy: number; x: number; y: number; base: HTMLElement; knob: HTMLElement; active: boolean }

export type TouchButton = 'grenade' | 'swap' | 'zoom' | 'melee' | 'pickup' | 'reload' | 'score' | 'pause';

/** Twin virtual joysticks + action buttons, implemented with DOM pointer events (multi-touch). */
export class TouchControls {
  root: HTMLElement;
  move = { x: 0, y: 0 };
  aim = { x: 0, y: 0, active: false };
  onButton: ((b: TouchButton) => void) | null = null;
  private left: Stick;
  private right: Stick;
  private radius = 60;
  private buttons = new Map<TouchButton, HTMLElement>();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch-root';
    this.root.innerHTML = `
      <div class="tzone tzone-left"></div>
      <div class="tzone tzone-right"></div>
      <div class="stick" data-s="l"><div class="knob"></div></div>
      <div class="stick" data-s="r"><div class="knob"></div></div>
      <div class="tbtns">
        <button class="tbtn" data-b="zoom">🔭</button>
        <button class="tbtn" data-b="grenade">💣</button>
        <button class="tbtn" data-b="melee">👊</button>
        <button class="tbtn" data-b="swap">⇄</button>
        <button class="tbtn" data-b="reload">⟳</button>
      </div>
      <button class="tbtn tbtn-pickup" data-b="pickup">Pick up</button>
    `;
    parent.appendChild(this.root);
    const sticks = this.root.querySelectorAll<HTMLElement>('.stick');
    this.left = { id: -1, ox: 0, oy: 0, x: 0, y: 0, base: sticks[0], knob: sticks[0].firstElementChild as HTMLElement, active: false };
    this.right = { id: -1, ox: 0, oy: 0, x: 0, y: 0, base: sticks[1], knob: sticks[1].firstElementChild as HTMLElement, active: false };
    this.bindZone(this.root.querySelector('.tzone-left')!, this.left);
    this.bindZone(this.root.querySelector('.tzone-right')!, this.right);
    this.root.querySelectorAll<HTMLElement>('.tbtn').forEach((b) => {
      const name = b.dataset.b as TouchButton;
      this.buttons.set(name, b);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('down');
        this.onButton?.(name);
      });
      const up = () => b.classList.remove('down');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
    });
    this.applySettings();
    this.setPickup(null);
  }

  applySettings() {
    this.radius = 58 * controls.size;
    this.root.style.setProperty('--tsize', String(controls.size));
    this.root.style.setProperty('--topacity', String(controls.opacity));
    for (const s of [this.left, this.right]) {
      s.base.style.width = s.base.style.height = `${this.radius * 2}px`;
      s.knob.style.width = s.knob.style.height = `${this.radius * 0.9}px`;
    }
    this.placeIdle();
  }

  /** Idle sticks are shown at their default spots so players know where to touch. */
  private placeIdle() {
    const w = window.innerWidth, h = window.innerHeight;
    const m = this.radius + 26;
    if (!this.left.active) this.setStick(this.left, m + 10, h - m, 0, 0);
    if (!this.right.active) this.setStick(this.right, w - m - 10, h - m, 0, 0);
    this.left.base.classList.toggle('idle', !this.left.active);
    this.right.base.classList.toggle('idle', !this.right.active);
  }

  private setStick(s: Stick, ox: number, oy: number, dx: number, dy: number) {
    s.base.style.transform = `translate(${ox - this.radius}px, ${oy - this.radius}px)`;
    s.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  private bindZone(zone: HTMLElement, s: Stick) {
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (s.active) return;
      s.active = true;
      s.id = e.pointerId;
      s.ox = e.clientX; s.oy = e.clientY;
      s.x = s.y = 0;
      try { zone.setPointerCapture(e.pointerId); } catch { /* */ }
      s.base.classList.remove('idle');
      this.setStick(s, s.ox, s.oy, 0, 0);
      this.sync();
    });
    zone.addEventListener('pointermove', (e) => {
      if (!s.active || e.pointerId !== s.id) return;
      e.preventDefault();
      let dx = e.clientX - s.ox, dy = e.clientY - s.oy;
      const d = Math.hypot(dx, dy);
      const r = this.radius;
      if (d > r) {
        // drag the base along so the stick never feels "stuck"
        const ex = d - r;
        s.ox += (dx / d) * ex; s.oy += (dy / d) * ex;
        dx = e.clientX - s.ox; dy = e.clientY - s.oy;
      }
      s.x = dx / r; s.y = dy / r;
      this.setStick(s, s.ox, s.oy, dx * 0.55, dy * 0.55);
      this.sync();
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== s.id) return;
      s.active = false; s.id = -1; s.x = s.y = 0;
      this.placeIdle();
      this.sync();
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  private sync() {
    this.move.x = this.left.x; this.move.y = this.left.y;
    this.aim.x = this.right.x; this.aim.y = this.right.y; this.aim.active = this.right.active;
  }

  setPickup(label: string | null) {
    const b = this.buttons.get('pickup')!;
    if (label) { b.textContent = '✋ ' + label; b.style.display = ''; } else b.style.display = 'none';
  }

  setZoomed(z: boolean) { this.buttons.get('zoom')?.classList.toggle('on', z); }

  show(v: boolean) { this.root.style.display = v ? '' : 'none'; if (v) this.placeIdle(); }

  resize() { this.placeIdle(); }

  destroy() { this.root.remove(); }
}
