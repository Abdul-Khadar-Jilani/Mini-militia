import Phaser from 'phaser';
import { type GameMap, solidAtPx } from '../sim/maps.ts';

interface Piece { img: Phaser.GameObjects.Image; vx: number; vy: number; vr: number; life: number; max: number; bounce: number }

/** Cheap physical debris: shell casings, helmet/gun pops on death, rock chunks from explosions. */
export class Debris {
  private pieces: Piece[] = [];
  private pool = new Map<string, Phaser.GameObjects.Image[]>();
  private scene: Phaser.Scene;
  private map: GameMap;

  constructor(scene: Phaser.Scene, map: GameMap) {
    this.scene = scene;
    this.map = map;
  }

  spawn(tex: string, x: number, y: number, vx: number, vy: number, life = 1.2, tint = 0xffffff, scale = 1, bounce = 0.35) {
    if (this.pieces.length > 90) this.kill(0);
    const list = this.pool.get(tex);
    const img = list?.pop() ?? this.scene.add.image(0, 0, tex).setDepth(13);
    img.setTexture(tex).setVisible(true).setPosition(x, y).setTint(tint).setScale(scale).setAlpha(1).setRotation(Math.random() * 6);
    this.pieces.push({ img, vx, vy, vr: (Math.random() - 0.5) * 20, life, max: life, bounce });
  }

  private kill(i: number) {
    const p = this.pieces[i];
    p.img.setVisible(false);
    const key = p.img.texture.key;
    let l = this.pool.get(key);
    if (!l) this.pool.set(key, (l = []));
    l.push(p.img);
    this.pieces.splice(i, 1);
  }

  update(dt: number) {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      p.life -= dt;
      if (p.life <= 0) { this.kill(i); continue; }
      p.vy = Math.min(900, p.vy + 1300 * dt);
      const img = p.img;
      const nx = img.x + p.vx * dt, ny = img.y + p.vy * dt;
      if (solidAtPx(this.map, nx, img.y)) { p.vx *= -p.bounce; } else img.x = nx;
      if (solidAtPx(this.map, img.x, ny)) {
        p.vy *= -p.bounce; p.vx *= 0.7; p.vr *= 0.6;
        if (Math.abs(p.vy) < 40) p.vy = 0;
      } else img.y = ny;
      img.rotation += p.vr * dt;
      if (p.life < 0.4) img.alpha = p.life / 0.4;
    }
  }
}

/** Floating damage numbers / small labels. */
export class FloatText {
  private pool: Phaser.GameObjects.Text[] = [];
  private scene: Phaser.Scene;
  constructor(scene: Phaser.Scene) { this.scene = scene; }

  show(x: number, y: number, text: string, color: string, size = 15) {
    const t = this.pool.pop() ?? this.scene.add.text(0, 0, '', { fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', stroke: '#000', strokeThickness: 4 }).setOrigin(0.5).setDepth(40);
    t.setText(text).setColor(color).setFontSize(size).setPosition(x + (Math.random() - 0.5) * 16, y).setAlpha(1).setScale(0.6).setVisible(true);
    this.scene.tweens.add({ targets: t, y: y - 42, scale: 1, duration: 260, ease: 'Back.Out' });
    this.scene.tweens.add({ targets: t, alpha: 0, delay: 450, duration: 350, onComplete: () => { t.setVisible(false); this.pool.push(t); } });
  }
}
