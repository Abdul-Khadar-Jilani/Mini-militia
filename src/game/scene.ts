import Phaser from 'phaser';
import type { ClientSession, ViewPlayer, ViewProj } from '../net/client.ts';
import type { HostSession } from '../net/host.ts';
import { segmentWallT } from '../sim/world.ts';
import { PH, PH_CROUCH, TILE } from '../sim/constants.ts';
import type { GameMap } from '../sim/maps.ts';
import { SF_ALIVE, SF_CROUCH, SF_DMG, SF_GROUND, SF_JET, SF_PROT, SF_RELOAD, SF_SHIELD, SF_SPEED, type GameEvent } from '../sim/types.ts';
import { isTeamMode } from '../sim/types.ts';
import { POWER_IDS, POWERS, WEAPON_IDS, WEAPONS } from '../sim/weapons.ts';
import { makeMapTextures, makeTextures, tileIndexData } from './textures.ts';
import { Debris, FloatText } from './fx.ts';
import type { InputManager } from './input.ts';
import { type Hud, TEAM_COLORS } from '../ui/hud.ts';
import { sfx } from '../audio.ts';
import { colorHex, controls, saveControls } from '../settings.ts';
import { toast } from '../ui/dom.ts';

export interface GameContext {
  client: ClientSession;
  host: HostSession | null;
  input: InputManager;
  hud: Hud;
  renderScale: () => number;
  onEnd: (winner: string) => void;
}

const VIEW_H = 540;
const VIEW_W = 920;

class PlayerSprite {
  c: Phaser.GameObjects.Container;
  legL: Phaser.GameObjects.Image;
  legR: Phaser.GameObjects.Image;
  body: Phaser.GameObjects.Image;
  face: Phaser.GameObjects.Image;
  helmet: Phaser.GameObjects.Image;
  pack: Phaser.GameObjects.Image;
  flame: Phaser.GameObjects.Image;
  gun: Phaser.GameObjects.Image;
  bubble: Phaser.GameObjects.Image;
  name: Phaser.GameObjects.Text;
  hpBg: Phaser.GameObjects.Rectangle;
  hp: Phaser.GameObjects.Rectangle;
  weapon = -2;
  skin = 0;
  phase = 0;
  seen = 0;
  color = -1;
  label = '';

  constructor(s: Phaser.Scene) {
    this.legL = s.add.image(-4, -15, 'leg').setOrigin(0.5, 0);
    this.legR = s.add.image(4, -15, 'leg').setOrigin(0.5, 0);
    this.flame = s.add.image(-9, -10, 'flame').setOrigin(0.5, 0).setVisible(false);
    this.pack = s.add.image(-9, -28, 'jetpack');
    this.body = s.add.image(0, -26, 'body');
    this.face = s.add.image(1, -42, 'face');
    this.helmet = s.add.image(0, -41, 'helmet-0').setOrigin(0.5, 21 / 22);
    this.gun = s.add.image(0, -30, 'gun-pistol').setOrigin(6 / 30, 0.5);
    this.bubble = s.add.image(0, -24, 'bubble').setVisible(false);
    this.c = s.add.container(0, 0, [this.flame, this.legL, this.legR, this.pack, this.body, this.face, this.helmet, this.gun, this.bubble]).setDepth(10);
    this.name = s.add.text(0, 0, '', { fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#fff', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5, 1).setDepth(20);
    this.hpBg = s.add.rectangle(0, 0, 30, 4, 0x000000, 0.6).setOrigin(0.5).setDepth(20);
    this.hp = s.add.rectangle(0, 0, 30, 4, 0x3ddc84).setOrigin(0, 0.5).setDepth(21);
  }

  setVisible(v: boolean) {
    this.c.setVisible(v); this.name.setVisible(v); this.hpBg.setVisible(v); this.hp.setVisible(v);
  }

  destroy() { this.c.destroy(); this.name.destroy(); this.hpBg.destroy(); this.hp.destroy(); }
}

interface VisBullet { img: Phaser.GameObjects.Image; x: number; y: number; vx: number; vy: number; life: number; max: number; id: number; flame: boolean }

export class GameScene extends Phaser.Scene {
  ctx!: GameContext;
  map!: GameMap;
  private sprites = new Map<number, PlayerSprite>();
  private projSprites = new Map<number, Phaser.GameObjects.Image>();
  private pickSprites = new Map<number, Phaser.GameObjects.Container>();
  private bullets: VisBullet[] = [];
  private bulletPool: Phaser.GameObjects.Image[] = [];
  private flashPool: Phaser.GameObjects.Image[] = [];
  private view: ViewPlayer[] = [];
  private projs: ViewProj[] = [];
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private blood!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hills!: Phaser.GameObjects.TileSprite;
  private aimLine!: Phaser.GameObjects.Graphics;
  private reticleOn = false;
  private camX = 0;
  private camY = 0;
  private zoomF = 1;
  private frame = 0;
  private fpsEl: HTMLElement | null = null;
  private lastLocal: { x: number; y: number } | null = null;
  private jetSound = false;
  private debris!: Debris;
  private zoneGfx!: Phaser.GameObjects.Graphics;
  private ftext!: FloatText;
  private hitMarkT = 0;
  private hitMarkHs = false;
  private streak = 0;
  private multi = 0;
  private lastKillT = -99;
  private anyKill = false;
  private kickX = 0;
  private kickY = 0;
  private heartT = 0;
  private landInfo = new Map<number, { g: boolean; vy: number; y: number }>();

  constructor() { super('game'); }

  init(ctx: GameContext) {
    this.ctx = ctx;
  }

  create() {
    const c = this.ctx.client;
    this.map = c.map!;
    makeTextures(this);
    makeMapTextures(this, this.map);
    this.sprites.clear(); this.projSprites.clear(); this.pickSprites.clear();
    this.bullets = []; this.bulletPool = []; this.flashPool = [];

    const th = this.map.theme;
    document.getElementById('game')!.style.background = `linear-gradient(${colorHex(th.sky[0])}, ${colorHex(th.sky[1])})`;
    this.hills = this.add.tileSprite(0, 0, 1024, 200, 'hills-' + this.map.id).setScrollFactor(0).setOrigin(0.5, 1).setDepth(-10);

    const tm = this.make.tilemap({ data: tileIndexData(this.map), tileWidth: TILE, tileHeight: TILE });
    const ts = tm.addTilesetImage('tiles-' + this.map.id, 'tiles-' + this.map.id, TILE, TILE, 1, 2)!;
    tm.createLayer(0, ts, 0, 0)!.setDepth(0);

    this.sparks = this.add.particles(0, 0, 'dot', { emitting: false, speed: { min: 80, max: 320 }, lifespan: { min: 200, max: 450 }, scale: { start: 0.7, end: 0 }, tint: [0xffe080, 0xffa030, 0xffffff], gravityY: 400 }).setDepth(30);
    this.smoke = this.add.particles(0, 0, 'puff', { emitting: false, speed: { min: 10, max: 80 }, lifespan: { min: 400, max: 900 }, scale: { start: 0.5, end: 1.6 }, alpha: { start: 0.55, end: 0 }, tint: [0x888888, 0xaaaaaa, 0x666666] }).setDepth(25);
    this.blood = this.add.particles(0, 0, 'dot', { emitting: false, speed: { min: 60, max: 220 }, lifespan: { min: 250, max: 500 }, scale: { start: 0.6, end: 0.1 }, tint: [0xd03030, 0xff5050, 0x901010], gravityY: 700 }).setDepth(30);
    this.aimLine = this.add.graphics().setDepth(15);
    this.zoneGfx = this.add.graphics().setDepth(4);
    this.debris = new Debris(this, this.map);
    this.ftext = new FloatText(this);
    this.streak = this.multi = 0; this.anyKill = false; this.lastKillT = -99; this.landInfo.clear();

    this.cameras.main.setBounds(0, 0, this.map.width, this.map.height);
    this.cameras.main.setRoundPixels(false);
    this.ctx.hud.setMap(this.map);
    this.ctx.client.onevent = (e, own) => this.onEvent(e, own);
    this.fpsEl = document.querySelector('.fps');
    this.events.once('shutdown', () => { this.ctx.client.onevent = null; sfx.jet(false); document.body.classList.remove('reticle'); });
  }

  private mouseAim = (): number | null => {
    const lp = this.lastLocal;
    if (!lp) return null;
    const rs = this.ctx.renderScale();
    const m = this.ctx.input.mouse;
    const wp = this.cameras.main.getWorldPoint(m.x * rs, m.y * rs);
    const crouch = this.ctx.client.localPos()?.m.crouch;
    return Math.atan2(wp.y - (lp.y - (crouch ? PH_CROUCH : PH) * 0.68), wp.x - lp.x);
  };

  update(_time: number, delta: number) {
    const { client, host, input, hud } = this.ctx;
    const dt = delta / 1000;
    this.frame++;
    client.update(delta, () => input.sample(this.mouseAim, 1 / 30), host ? () => host.tick() : undefined);
    if (!client.map) return;

    const local = client.localPos();
    this.lastLocal = local ? { x: local.x, y: local.y } : null;
    client.viewPlayers(this.view);
    this.renderPlayers(local);
    this.renderProjs();
    this.renderPickups();
    this.updateBullets(dt);
    this.debris.update(dt);
    this.renderZone(local);
    if (this.hitMarkT > 0) this.hitMarkT -= dt;
    this.kickX *= Math.exp(-dt * 14); this.kickY *= Math.exp(-dt * 14);
    this.updateCamera(local, dt);
    // low health: pulsing vignette + heartbeat
    const me0 = client.me;
    const low = !!me0 && !!me0.alive && me0.hp > 0 && me0.hp < 35 && client.latest?.ph === 0;
    hud.setLowHp(low);
    if (low) { this.heartT -= dt; if (this.heartT <= 0) { this.heartT = 0.9; sfx.heartbeat(); } } else this.heartT = 0;

    const fuel = local ? local.m.fuel : client.me?.f ?? 0;
    hud.update(client, this.view, local, fuel, dt);
    const near = client.me?.alive && client.me.near ? WEAPONS[WEAPON_IDS[client.me.near - 1]].name : null;
    input.touch?.setPickup(near);
    const jet = !!local?.m.jetting;
    if (jet !== this.jetSound) { this.jetSound = jet; sfx.jet(jet); }
    this.autoQuality(dt);
    if (this.fpsEl && this.frame % 20 === 0) this.fpsEl.textContent = `${Math.round(this.game.loop.actualFps)} fps${client.ping ? ' · ' + client.ping + ' ms' : ''}`;
  }

  // ------------------------------------------------------------------ players
  private renderPlayers(local: ReturnType<ClientSession['localPos']>) {
    const c = this.ctx.client;
    const tdm = isTeamMode(c.settings?.mode);
    const now = this.time.now;
    const seen = this.frame;
    for (const vp of this.view) {
      let sp = this.sprites.get(vp.id);
      if (!sp) { sp = new PlayerSprite(this); this.sprites.set(vp.id, sp); }
      sp.seen = seen;
      const alive = !!(vp.flags & SF_ALIVE);
      if (!alive) { sp.setVisible(false); continue; }
      sp.setVisible(true);
      const isMe = vp.id === c.pid;
      let x = vp.x, y = vp.y, aim = vp.aim, flags = vp.flags, vx = vp.vx, w = vp.w;
      if (isMe && local) {
        x = local.x; y = local.y; aim = this.ctx.input.aim; vx = local.m.vx;
        flags = (flags & ~(SF_CROUCH | SF_JET | SF_GROUND)) | (local.m.crouch ? SF_CROUCH : 0) | (local.m.jetting ? SF_JET : 0) | (local.m.onGround ? SF_GROUND : 0);
        const me = c.me;
        if (me) { const sl = me.s[me.cur]; w = sl ? sl[0] : -1; }
      }
      const r = c.roster.get(vp.id);
      const color = tdm && r ? TEAM_COLORS[r.team] ?? 0xffffff : r?.color ?? 0xffffff;
      if (sp.color !== color) { sp.color = color; sp.body.setTint(color); sp.helmet.setTint(color); }
      const skin = r?.skin ?? 0;
      if (sp.skin !== skin) { sp.skin = skin; sp.helmet.setTexture('helmet-' + skin); }
      const label = r ? r.name : '';
      if (sp.label !== label) { sp.label = label; sp.name.setText(label); }
      if (sp.weapon !== w) {
        sp.weapon = w;
        const id = WEAPON_IDS[w];
        if (id) { sp.gun.setTexture('gun-' + id); sp.gun.setOrigin(6 / sp.gun.width, 0.5); sp.gun.setVisible(true); } else sp.gun.setVisible(false);
      }
      const facing = Math.cos(aim) >= 0 ? 1 : -1;
      const crouch = !!(flags & SF_CROUCH);
      const ground = !!(flags & SF_GROUND);
      const jet = !!(flags & SF_JET);
      sp.c.setPosition(x, y);
      sp.c.scaleX = facing;
      const dy = crouch ? 12 : 0;
      sp.body.y = -26 + dy; sp.face.y = -42 + dy; sp.helmet.y = -41 + dy; sp.pack.y = -28 + dy; sp.gun.y = -30 + dy;
      sp.flame.y = -10 + dy;
      // legs
      if (ground && Math.abs(vx) > 20) sp.phase += Math.abs(vx) * 0.0009 * this.game.loop.delta;
      const swing = ground ? Math.sin(sp.phase) * Math.min(1, Math.abs(vx) / 200) * 0.7 : jet ? 0.35 : 0.2;
      const legY = crouch ? -8 : -15;
      sp.legL.y = sp.legR.y = legY;
      sp.legL.scaleY = sp.legR.scaleY = crouch ? 0.55 : 1;
      sp.legL.rotation = swing * facing * (ground ? 1 : 1);
      sp.legR.rotation = -swing * facing * (ground ? 1 : -1);
      sp.gun.rotation = facing > 0 ? aim : Math.PI - aim;
      sp.flame.setVisible(jet);
      // landing / running dust
      const li = this.landInfo.get(vp.id) ?? { g: ground, vy: 0, y };
      const fallV = (y - li.y) / Math.max(0.001, this.game.loop.delta / 1000);
      if (ground && !li.g && li.vy > 250) {
        this.smoke.explode(Math.min(6, 2 + (li.vy / 200) | 0), x, y);
        if (isMe) sfx.land(Math.min(1, li.vy / 700));
      } else if (ground && Math.abs(vx) > 180 && this.frame % 9 === 0) this.smoke.emitParticleAt(x - Math.sign(vx) * 8, y - 2, 1);
      this.landInfo.set(vp.id, { g: ground, vy: ground ? 0 : fallV, y });
      if (jet) { sp.flame.scaleY = 0.7 + Math.random() * 0.5; if (this.frame % 4 === 0) this.smoke.emitParticleAt(x - 9 * facing, y + 6 + dy, 1); }
      const prot = !!(flags & SF_PROT);
      sp.c.alpha = prot ? (Math.floor(now / 100) % 2 ? 0.35 : 0.85) : 1;
      sp.bubble.setVisible(!!(flags & SF_SHIELD));
      if (flags & SF_SHIELD) sp.bubble.setScale(1 + Math.sin(now / 160) * 0.04).setY(-24 + dy * 0.5);
      if (flags & SF_SPEED && this.frame % 3 === 0) this.sparks.emitParticleAt(x - Math.cos(aim) * 0 - facing * 10, y - 20, 1);
      const dmgOn = !!(flags & SF_DMG);
      sp.body.setTint(dmgOn && Math.floor(now / 140) % 2 ? 0xff4b6e : sp.color);
      void SF_RELOAD;
      // labels
      const top = y - (crouch ? 50 : 62);
      sp.name.setPosition(x, top - 6).setVisible(!isMe);
      sp.hpBg.setPosition(x, top - 1).setVisible(!isMe);
      sp.hp.setPosition(x - 15, top - 1).setVisible(!isMe);
      sp.hp.width = 30 * Math.max(0, vp.hp) / 100;
      sp.hp.fillColor = vp.hp > 60 ? 0x3ddc84 : vp.hp > 30 ? 0xffc93c : 0xff4b4b;
    }
    for (const [id, sp] of this.sprites) if (sp.seen !== seen) { sp.destroy(); this.sprites.delete(id); }

    // sniper laser
    this.aimLine.clear();
    const me = c.me;
    // hide the system cursor only while our reticle is drawn under it
    const reticle = !!(local && me && me.alive && this.ctx.input.mouse.seen);
    if (reticle !== this.reticleOn) { this.reticleOn = reticle; document.body.classList.toggle('reticle', reticle); }
    if (local && me && me.alive) {
      const sl = me.s[me.cur];
      {
        const a = this.ctx.input.aim;
        const sy0 = local.y - (local.m.crouch ? PH_CROUCH : PH) * 0.68;
        // with a mouse the reticle sits under the pointer (the system cursor is hidden in-game);
        // on touch it floats a fixed distance out along the aim
        let rx = local.x + Math.cos(a) * 110, ry = sy0 + Math.sin(a) * 110;
        const ms = this.ctx.input.mouse;
        if (ms.seen) {
          const rs = this.ctx.renderScale();
          const wp = this.cameras.main.getWorldPoint(ms.x * rs, ms.y * rs);
          rx = wp.x; ry = wp.y;
        }
        // dark outline under a white core so it reads on every sky and wall
        for (const [w, col, al] of [[4.5, 0x000000, 0.55], [2, 0xffffff, 0.95]] as const) {
          this.aimLine.lineStyle(w, col, al);
          this.aimLine.strokeCircle(rx, ry, 7);
          this.aimLine.lineBetween(rx - 11, ry, rx - 4, ry); this.aimLine.lineBetween(rx + 4, ry, rx + 11, ry);
          this.aimLine.lineBetween(rx, ry - 11, rx, ry - 4); this.aimLine.lineBetween(rx, ry + 4, rx, ry + 11);
        }
        if (this.hitMarkT > 0) {
          const k = 6 + (0.18 - this.hitMarkT) * 40;
          this.aimLine.lineStyle(3, this.hitMarkHs ? 0xffd23c : 0xffffff, Math.min(1, this.hitMarkT / 0.1));
          this.aimLine.lineBetween(rx - k - 6, ry - k - 6, rx - k, ry - k); this.aimLine.lineBetween(rx + k + 6, ry - k - 6, rx + k, ry - k);
          this.aimLine.lineBetween(rx - k - 6, ry + k + 6, rx - k, ry + k); this.aimLine.lineBetween(rx + k + 6, ry + k + 6, rx + k, ry + k);
        }
      }
      if (sl && (WEAPON_IDS[sl[0]] === 'sniper' || this.ctx.input.zoom)) {
        const sy = local.y - (local.m.crouch ? PH_CROUCH : PH) * 0.68;
        const a = this.ctx.input.aim;
        const len = 900;
        const x1 = local.x + Math.cos(a) * len, y1 = sy + Math.sin(a) * len;
        const t = segmentWallT(this.map, local.x, sy, x1, y1);
        const f = t < 0 ? 1 : t;
        const ax = local.x + Math.cos(a) * 30, ay = sy + Math.sin(a) * 30, bx = local.x + (x1 - local.x) * f, by = sy + (y1 - sy) * f;
        // dark outline + per-map colour so the line never blends into the background
        this.aimLine.lineStyle(4, 0x000000, 0.5);
        this.aimLine.lineBetween(ax, ay, bx, by);
        this.aimLine.lineStyle(1.75, this.map.theme.aim, 0.95);
        this.aimLine.lineBetween(ax, ay, bx, by);
      }
    }
  }

  private renderZone(local: { x: number; y: number } | null) {
    const g = this.zoneGfx;
    g.clear();
    const z = this.ctx.client.latest?.z;
    if (!z) return;
    const [x, y, r, holder] = z;
    const col = holder === 0 || holder === 1 ? TEAM_COLORS[holder] : holder === 2 ? 0xffffff : 0xffd23c;
    const pulse = 0.5 + Math.sin(this.time.now / 250) * 0.15;
    g.fillStyle(col, 0.12 + (holder === 2 ? pulse * 0.2 : 0));
    g.fillCircle(x, y, r);
    g.lineStyle(3, col, 0.7);
    g.strokeCircle(x, y, r);
    g.lineStyle(2, col, 0.35);
    g.strokeCircle(x, y, r * (0.55 + ((this.time.now / 1200) % 1) * 0.45));
    // arrow towards the hill when it is far away
    if (local) {
      const dx = x - local.x, dy = y - (local.y - 30);
      const d = Math.hypot(dx, dy);
      if (d > r + 140) {
        const a = Math.atan2(dy, dx);
        const ax = local.x + Math.cos(a) * 70, ay = local.y - 30 + Math.sin(a) * 70;
        g.fillStyle(col, 0.85);
        g.fillTriangle(ax + Math.cos(a) * 12, ay + Math.sin(a) * 12, ax + Math.cos(a + 2.5) * 9, ay + Math.sin(a + 2.5) * 9, ax + Math.cos(a - 2.5) * 9, ay + Math.sin(a - 2.5) * 9);
      }
    }
  }

  private renderProjs() {
    this.ctx.client.viewProjs(this.projs);
    const seen = new Set<number>();
    for (const p of this.projs) {
      seen.add(p.id);
      let s = this.projSprites.get(p.id);
      if (!s) { s = this.add.image(p.x, p.y, p.type === 0 ? 'rocket' : 'grenade').setDepth(12); this.projSprites.set(p.id, s); }
      s.setPosition(p.x, p.y);
      if (p.type === 0) { s.rotation = p.rot; if (this.frame % 2 === 0) this.smoke.emitParticleAt(p.x, p.y, 1); }
      else s.rotation += 0.2;
    }
    for (const [id, s] of this.projSprites) if (!seen.has(id)) { s.destroy(); this.projSprites.delete(id); }
  }

  private renderPickups() {
    const s = this.ctx.client.latest;
    if (!s) return;
    const seen = new Set<number>();
    const t = this.time.now / 1000;
    for (const k of s.K) {
      const [id, type, x, y] = k;
      seen.add(id);
      let c = this.pickSprites.get(id);
      if (!c) {
        const glow = this.add.image(0, 6, 'glow');
        const icon = type === 0 ? this.add.image(0, 0, 'medkit') : type >= 100 ? this.add.image(0, -4, 'pw-' + POWER_IDS[type - 100]) : this.add.image(0, 0, 'gun-' + WEAPON_IDS[type - 1]).setScale(0.9);
        c = this.add.container(x, y, [glow, icon]).setDepth(5);
        this.pickSprites.set(id, c);
      }
      c.setPosition(x, y - 6 + Math.sin(t * 3 + id) * 3);
    }
    for (const [id, c] of this.pickSprites) if (!seen.has(id)) { c.destroy(); this.pickSprites.delete(id); }
  }

  // ------------------------------------------------------------------ bullets
  private spawnBullet(id: number, x: number, y: number, vx: number, vy: number, life: number, color: number, flame = false) {
    const img = this.bulletPool.pop() ?? this.add.image(0, 0, 'bullet').setDepth(14);
    img.setTexture(flame ? 'puff' : 'bullet').setVisible(true).setPosition(x, y).setRotation(Math.atan2(vy, vx)).setTint(color).setScale(flame ? 0.35 : 1).setAlpha(1);
    img.setBlendMode(flame ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
    this.bullets.push({ img, x, y, vx, vy, life, max: life, id, flame });
  }

  /** Laser: instant beam from the muzzle to the first wall. */
  private beam(x: number, y: number, vx: number, vy: number, life: number, color: number) {
    const sp = Math.hypot(vx, vy) || 1;
    const len = sp * life;
    const x1 = x + (vx / sp) * len, y1 = y + (vy / sp) * len;
    const t = segmentWallT(this.map, x, y, x1, y1);
    const f = t < 0 ? 1 : t;
    const ex = x + (x1 - x) * f, ey = y + (y1 - y) * f;
    const L = Math.hypot(ex - x, ey - y);
    const img = this.add.image(x, y, 'beam').setOrigin(0, 0.5).setDepth(16).setTint(color).setRotation(Math.atan2(vy, vx)).setBlendMode(Phaser.BlendModes.ADD);
    img.displayWidth = L; img.displayHeight = 7;
    this.tweens.add({ targets: img, alpha: 0, displayHeight: 1, duration: 220, onComplete: () => img.destroy() });
    if (t >= 0) this.sparks.explode(5, ex, ey);
  }

  private killBullet(i: number) {
    const b = this.bullets[i];
    b.img.setVisible(false);
    this.bulletPool.push(b.img);
    this.bullets[i] = this.bullets[this.bullets.length - 1];
    this.bullets.pop();
  }

  private updateBullets(dt: number) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      const x1 = b.x + b.vx * dt, y1 = b.y + b.vy * dt;
      const t = segmentWallT(this.map, b.x, b.y, x1, y1);
      b.life -= dt;
      if (t >= 0) {
        const hx = b.x + (x1 - b.x) * t, hy = b.y + (y1 - b.y) * t;
        this.sparks.explode(3, hx, hy);
        this.killBullet(i);
        continue;
      }
      if (b.life <= 0) { this.killBullet(i); continue; }
      b.x = x1; b.y = y1;
      b.img.setPosition(x1, y1);
      if (b.flame) { const k = 1 - b.life / b.max; b.img.setScale(0.35 + k * 1.1).setAlpha(1 - k * 0.8); b.img.setTint(k < 0.4 ? 0xffd070 : 0xff5a1a); }
    }
  }

  private flash(x: number, y: number, rot: number, scale = 1) {
    const img = this.flashPool.pop() ?? this.add.image(0, 0, 'flash').setDepth(16);
    img.setVisible(true).setPosition(x, y).setRotation(rot).setScale(scale).setAlpha(1);
    this.time.delayedCall(50, () => { img.setVisible(false); this.flashPool.push(img); });
  }

  // ------------------------------------------------------------------ events
  private hearVol(x: number, y: number): number {
    const l = this.lastLocal ?? { x: this.camX, y: this.camY };
    const d = Math.hypot(x - l.x, y - l.y);
    return Math.max(0, 1 - d / 1400);
  }

  private onEvent(e: GameEvent, _own: boolean) {
    const c = this.ctx.client;
    switch (e.e) {
      case 'shot': {
        const d = WEAPONS[e.w];
        let fx = 0, fy = 0;
        for (const b of e.b) {
          if (e.w === 'laser') this.beam(b[1], b[2], b[3], b[4], b[5], d.color);
          else this.spawnBullet(b[0], b[1], b[2], b[3], b[4], b[5], d.color, e.w === 'flamer');
          fx = b[1]; fy = b[2];
        }
        if (e.b.length && e.w !== 'flamer') this.flash(fx, fy, Math.atan2(e.b[0][4], e.b[0][3]), e.w === 'shotgun' ? 1.6 : 1);
        if (e.w === 'rocket') {
          const sp = this.sprites.get(e.o);
          if (sp) this.flash(sp.c.x, sp.c.y - 30, 0, 1.4);
        } else if (e.w === 'shotgun' || e.w === 'sniper') this.smoke.explode(2, fx, fy);
        const v = e.o === c.pid ? 1 : this.hearVol(fx, fy) * 0.8;
        sfx.shot(e.w, v);
        const shooter = this.sprites.get(e.o);
        if (shooter && e.w !== 'rocket' && e.w !== 'flamer' && e.w !== 'laser' && v > 0.2) {
          const f = shooter.c.scaleX;
          this.debris.spawn('casing', shooter.c.x + f * 4, shooter.c.y - 32, -f * (60 + Math.random() * 90), -160 - Math.random() * 120, 1.4, e.w === 'shotgun' ? 0xd04040 : 0xffffff, e.w === 'sniper' ? 1.4 : 1);
        }
        if (e.o === c.pid && e.b.length) {
          const kick = ({ pistol: 3, smg: 2, shotgun: 10, sniper: 14, rocket: 9, flamer: 0.5, laser: 6 } as Record<string, number>)[e.w] ?? 3;
          const sp = Math.hypot(e.b[0][3], e.b[0][4]) || 1;
          this.kickX -= (e.b[0][3] / sp) * kick; this.kickY -= (e.b[0][4] / sp) * kick;
        }
        if (e.o === c.pid && e.w !== 'pistol' && e.w !== 'smg' && e.w !== 'flamer') this.cameras.main.shake(70, e.w === 'shotgun' ? 0.004 : 0.003);
        break;
      }
      case 'bx': {
        const i = this.bullets.findIndex((b) => b.id === e.id);
        if (i >= 0) this.killBullet(i);
        this.blood.explode(5, e.x, e.y);
        break;
      }
      case 'boom': {
        this.sparks.explode(18, e.x, e.y);
        this.smoke.explode(10, e.x, e.y);
        const ring = this.add.image(e.x, e.y, 'ring').setDepth(31).setScale(0.2).setTint(0xffb040);
        this.tweens.add({ targets: ring, scale: (e.r / 32) * 1.1, alpha: 0, duration: 350, onComplete: () => ring.destroy() });
        const fl = this.add.image(e.x, e.y, 'flash').setDepth(31).setScale(e.r / 14);
        this.tweens.add({ targets: fl, alpha: 0, duration: 250, onComplete: () => fl.destroy() });
        for (let i = 0; i < 7; i++) {
          const a = Math.random() * Math.PI * 2, sp = 200 + Math.random() * 300;
          this.debris.spawn('chunk', e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp - 200, 1.6, i % 2 ? this.map.theme.rock : this.map.theme.rockDark, 1 + Math.random());
        }
        const v = this.hearVol(e.x, e.y);
        sfx.boom(Math.max(0.15, v));
        if (v > 0.5) this.cameras.main.shake(220, 0.012 * v);
        break;
      }
      case 'hurt':
        if (e.v === c.pid) { this.ctx.hud.hurt(); sfx.hurt(); if (controls.touch !== 'off') navigator.vibrate?.(e.d > 40 ? 60 : 25); }
        else if (e.a === c.pid) {
          sfx.hit();
          if (e.hs) sfx.headshot();
          this.hitMarkT = 0.18; this.hitMarkHs = !!e.hs;
        }
        if (e.a === c.pid && e.v !== c.pid) this.ftext.show(e.x, e.y - 14, String(e.d), e.hs ? '#ffd23c' : '#ffffff', e.hs ? 19 : 15);
        else if (e.v === c.pid) this.ftext.show(e.x, e.y - 14, '-' + e.d, '#ff6b6b', 13);
        this.blood.explode(Math.min(10, 2 + (e.d / 10) | 0), e.x, e.y);
        break;
      case 'kill': {
        const ka = c.roster.get(e.a), kv = c.roster.get(e.v);
        const tdm = isTeamMode(c.settings?.mode);
        const col = (r: typeof ka) => colorHex(r ? (tdm ? TEAM_COLORS[r.team] ?? r.color : r.color) : 0xffffff);
        this.ctx.hud.addKill(ka?.name ?? '?', col(ka), kv?.name ?? '?', col(kv), e.w, e.hs, e.a === c.pid || e.v === c.pid);
        if (e.v === c.pid) { this.ctx.hud.lastKiller = e.a !== e.v ? ka?.name ?? '' : ''; sfx.death(); }
        else if (e.a === c.pid) sfx.kill();
        const sp = this.sprites.get(e.v);
        if (sp) {
          this.blood.explode(16, sp.c.x, sp.c.y - 24); this.smoke.explode(4, sp.c.x, sp.c.y - 20);
          const dir = Math.random() < 0.5 ? -1 : 1;
          this.debris.spawn(sp.helmet.texture.key, sp.c.x, sp.c.y - 46, dir * (80 + Math.random() * 120), -380, 2.5, sp.color, 1, 0.4);
          if (sp.gun.visible) this.debris.spawn(sp.gun.texture.key, sp.c.x, sp.c.y - 30, -dir * (60 + Math.random() * 100), -260, 2.5, 0xffffff, 0.9, 0.3);
        }
        const now = this.time.now / 1000;
        if (e.a === c.pid && e.v !== c.pid) {
          this.multi = now - this.lastKillT < 4 ? this.multi + 1 : 1;
          this.lastKillT = now;
          this.streak++;
          const multiNames = ['DOUBLE KILL', 'TRIPLE KILL', 'MULTI KILL', 'MEGA KILL'];
          const streakNames: Record<number, string> = { 3: 'KILLING SPREE', 5: 'RAMPAGE', 7: 'UNSTOPPABLE', 10: 'LEGENDARY' };
          let msg = '';
          let lvl = 0;
          if (this.multi >= 2) { msg = multiNames[Math.min(this.multi - 2, 3)]; lvl = this.multi; }
          else if (streakNames[this.streak]) { msg = streakNames[this.streak]; lvl = this.streak / 2; }
          else if (!this.anyKill) { msg = 'FIRST BLOOD'; lvl = 1; }
          if (msg) { this.ctx.hud.announce(msg, e.hs ? 'Headshot' : `${this.streak} kills in a row`); sfx.streak(lvl); }
          else if (e.hs) this.ctx.hud.announce('HEADSHOT', '', true);
        }
        if (e.v === c.pid) { this.streak = 0; this.multi = 0; }
        if (e.a !== e.v) this.anyKill = true;
        break;
      }
      case 'pick':
        if (e.p === c.pid) {
          if (e.w === 'shield' || e.w === 'speed' || e.w === 'damage') { sfx.power(); this.ctx.hud.announce(POWERS[e.w].name.toUpperCase() + '!', e.w === 'shield' ? 'Absorbs damage' : `${POWERS[e.w].time} seconds`, true); }
          else sfx.pickup();
        }
        break;
      case 'throw': if (this.hearVol(0, 0) >= 0 && e.p === c.pid) sfx.throw(); break;
      case 'melee': {
        const sp = this.sprites.get(e.p);
        if (sp) { this.tweens.add({ targets: sp.gun, x: 10 * 1, duration: 70, yoyo: true }); }
        if (e.p === c.pid || (sp && this.hearVol(sp.c.x, sp.c.y) > 0.5)) sfx.melee();
        break;
      }
      case 'reload': if (e.p === c.pid) sfx.reload(); break;
      case 'spawn': {
        if (e.p === c.pid) { sfx.spawn(); this.ctx.hud.lastKiller = ''; }
        break;
      }
      case 'zone':
        if (this.ctx.client.latest?.z) { this.ctx.hud.announce('THE HILL MOVED', 'Follow the arrow ⛰'); sfx.streak(1); }
        break;
      case 'end':
        sfx.end();
        this.ctx.onEnd(e.winner);
        break;
    }
  }

  // ------------------------------------------------------------------ camera
  private updateCamera(local: { x: number; y: number } | null, dt: number) {
    const cam = this.cameras.main;
    const W = cam.width, H = cam.height;
    const base = Math.min(H / VIEW_H, W / VIEW_W);
    const me = this.ctx.client.me;
    const sl = me?.s[me.cur];
    const wz = this.ctx.input.zoom && sl ? WEAPONS[WEAPON_IDS[sl[0]]].zoom : 1;
    this.zoomF += (wz - this.zoomF) * Math.min(1, dt * 6);
    const z = base / this.zoomF;
    cam.setZoom(z);
    let tx = this.camX, ty = this.camY;
    if (local) {
      const a = this.ctx.input.aim;
      const look = (this.zoomF - 1) * 0.9 + 0.08;
      tx = local.x + Math.cos(a) * (W / z) * 0.5 * look;
      ty = local.y - 30 + Math.sin(a) * (H / z) * 0.5 * look;
    } else if (this.lastDeath) { tx = this.lastDeath.x; ty = this.lastDeath.y; }
    if (this.camX === 0 && this.camY === 0) { this.camX = tx; this.camY = ty; }
    const k = Math.min(1, dt * 10);
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * k;
    if (local && Math.hypot(local.x - this.camX, local.y - this.camY) > 1500) { this.camX = tx; this.camY = ty; }
    cam.centerOn(this.camX + this.kickX, this.camY + this.kickY);
    if (local) this.lastDeath = { x: local.x, y: local.y };
    // parallax hills: scroll-factor-0 objects are scaled around the screen centre
    const vw = W / z, vh = H / z;
    this.hills.setPosition(W / 2, H / 2 + vh / 2 + 20);
    this.hills.setSize(vw + 4, 200);
    this.hills.tilePositionX = cam.scrollX * 0.25;
    this.hills.y += Math.max(-80, Math.min(120, (this.map.height - (cam.scrollY + vh)) * 0.15));
    void controls;
  }

  private lastDeath: { x: number; y: number } | null = null;
  private slowT = 0;

  /** Drop the render resolution if the device can't keep up (keeps phones near 60 fps). */
  private autoQuality(dt: number) {
    const fps = this.game.loop.actualFps;
    if (fps < 45 && document.visibilityState === 'visible') this.slowT += dt; else this.slowT = Math.max(0, this.slowT - dt);
    if (this.slowT > 5 && controls.quality > 0.75 && this.ctx.renderScale() > 0.75) {
      this.slowT = 0;
      controls.quality = Math.max(0.75, Math.min(controls.quality, this.ctx.renderScale()) - 0.25);
      saveControls();
      window.dispatchEvent(new Event('resize'));
      toast(`Lowered resolution to keep the game smooth (${controls.quality.toFixed(2)}×). Change it in Controls.`);
    }
  }
}
