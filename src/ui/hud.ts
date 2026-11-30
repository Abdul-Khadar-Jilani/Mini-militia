import type { ClientSession, ViewPlayer } from '../net/client.ts';
import type { GameMap } from '../sim/maps.ts';
import { WEAPON_IDS, WEAPONS } from '../sim/weapons.ts';
import { SF_ALIVE } from '../sim/types.ts';
import { isTeamMode } from '../sim/types.ts';
import { colorHex } from '../settings.ts';
import { esc } from './dom.ts';

export const TEAM_COLORS = [0xff5a4e, 0x4ea2ff];
export const TEAM_NAMES = ['Red', 'Blue'];

/** DOM heads-up display. Values are only written when they change. */
export class Hud {
  root: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  private mini: HTMLCanvasElement;
  private miniBg: HTMLCanvasElement | null = null;
  private miniScale = 1;
  private cache = new Map<string, string>();
  private feed: { el: HTMLElement; t: number }[] = [];
  private miniTimer = 0;
  scoreboardOpen = false;
  onPause: (() => void) | null = null;
  onFullscreen: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="hud-tl">
        <div class="bar hp"><i></i><span></span></div>
        <div class="bar fuel"><i></i></div>
        <div class="weap"></div>
      </div>
      <div class="hud-tc"><div class="timer"></div><div class="score"></div></div>
      <div class="hud-tr"><canvas class="minimap"></canvas><div class="feed"></div></div>
      <div class="hud-btns">
        <button class="hbtn" data-a="score" title="Scoreboard (Tab)">🏆</button>
        <button class="hbtn" data-a="fs" title="Fullscreen">⛶</button>
        <button class="hbtn" data-a="pause" title="Menu (Esc)">☰</button>
      </div>
      <div class="hud-msg"></div>
      <div class="hud-hint"></div>
      <div class="hurt-flash"></div>
      <div class="scoreboard hidden"></div>
      <div class="netwarn hidden">Connection unstable…</div>
    `;
    parent.appendChild(this.root);
    for (const k of ['hp', 'fuel', 'weap', 'timer', 'score', 'feed', 'hud-msg', 'hud-hint', 'hurt-flash', 'scoreboard', 'netwarn']) {
      this.els[k] = this.root.querySelector('.' + k)!;
    }
    this.mini = this.root.querySelector('.minimap')!;
    this.root.querySelectorAll<HTMLElement>('.hbtn').forEach((b) => b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const a = b.dataset.a;
      if (a === 'pause') this.onPause?.();
      else if (a === 'fs') this.onFullscreen?.();
      else if (a === 'score') this.showScoreboard(!this.scoreboardOpen);
    }));
    if (!document.fullscreenEnabled && !(document as any).webkitFullscreenEnabled) (this.root.querySelector('[data-a=fs]') as HTMLElement).style.display = 'none';
  }

  setMap(m: GameMap) {
    const w = 160;
    this.miniScale = w / m.width;
    const h = Math.round(m.height * this.miniScale);
    this.mini.width = w; this.mini.height = h;
    const bg = document.createElement('canvas');
    bg.width = w; bg.height = h;
    const g = bg.getContext('2d')!;
    g.fillStyle = 'rgba(10,15,30,0.55)'; g.fillRect(0, 0, w, h);
    const ts = m.width / m.cols * this.miniScale;
    for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
      const t = m.tiles[r * m.cols + c];
      if (!t) continue;
      g.fillStyle = t === 1 ? 'rgba(200,190,170,0.75)' : 'rgba(230,210,150,0.6)';
      g.fillRect(c * ts, r * ts, Math.ceil(ts), t === 1 ? Math.ceil(ts) : Math.max(1, ts / 3));
    }
    this.miniBg = bg;
  }

  private set(key: string, html: string) {
    if (this.cache.get(key) === html) return;
    this.cache.set(key, html);
    this.els[key].innerHTML = html;
  }

  private setStyle(el: HTMLElement, key: string, prop: string, v: string) {
    const ck = key + prop;
    if (this.cache.get(ck) === v) return;
    this.cache.set(ck, v);
    el.style.setProperty(prop, v);
  }

  update(c: ClientSession, players: ViewPlayer[], localPos: { x: number; y: number } | null, fuel: number, dt: number) {
    const me = c.me;
    const s = c.latest;
    if (me) {
      const hp = Math.max(0, me.hp);
      this.setStyle(this.els.hp.firstElementChild as HTMLElement, 'hp', 'width', hp + '%');
      this.setStyle(this.els.hp, 'hpc', '--c', hp > 60 ? '#3ddc84' : hp > 30 ? '#ffc93c' : '#ff4b4b');
      (this.els.hp.lastElementChild as HTMLElement).textContent = String(hp);
      this.setStyle(this.els.fuel.firstElementChild as HTMLElement, 'fuel', 'width', Math.round(fuel) + '%');
      const slots = me.s.map((sl, i) => {
        if (!sl) return `<div class="slot empty">—</div>`;
        const d = WEAPONS[WEAPON_IDS[sl[0]]];
        const res = sl[2] < 0 ? '∞' : sl[2];
        return `<div class="slot ${i === me.cur ? 'cur' : ''}"><b>${d.name}</b> ${sl[1]}<small>/${res}</small></div>`;
      }).join('');
      const rl = me.rl > 0 ? `<div class="reload"><i style="width:${Math.round(me.rl * 100)}%"></i></div>` : '';
      const pw = (me.ar ? `<div class="pw" style="--c:#5ad1ff">🛡 ${me.ar}</div>` : '') + (me.sp ? `<div class="pw" style="--c:#ffe14a">⚡ ${Math.ceil(me.sp)}s</div>` : '') + (me.dm ? `<div class="pw" style="--c:#ff4b6e">2× ${Math.ceil(me.dm)}s</div>` : '');
      this.set('weap', slots + `<div class="gren">💣×${me.gr}</div>` + pw + rl);
      if (!me.alive && s && s.ph === 0) {
        const killer = this.lastKiller ? ` by <b>${esc(this.lastKiller)}</b>` : '';
        this.set('hud-msg', `<div class="dead">Eliminated${killer}<br><span>Respawning in ${Math.ceil(me.rs)}…</span></div>`);
      } else if (s && s.ph === 1) this.set('hud-msg', '');
      else this.set('hud-msg', '');
      this.set('hud-hint', me.alive && me.near ? `<span class="desk">Press <kbd>E</kbd> to pick up</span> ${WEAPONS[WEAPON_IDS[me.near - 1]].name}` : '');
    }
    if (s) {
      const tl = s.tl;
      this.set('timer', tl >= 0 ? `${Math.floor(tl / 60)}:${String(tl % 60).padStart(2, '0')}` : '∞');
      const koth = c.settings?.mode === 'koth';
      const lim = c.settings?.killLimit ? ` / ${koth ? c.settings.killLimit * 5 : c.settings.killLimit}` : '';
      if (isTeamMode(c.settings?.mode)) {
        const myTeam = c.roster.get(c.pid)?.team ?? -1;
        let tag = myTeam >= 0 ? `<div class="myteam" style="color:${colorHex(TEAM_COLORS[myTeam])}">You are ${TEAM_NAMES[myTeam]}</div>` : '';
        if (koth && s.z) {
          const h = s.z[3];
          const who = h === 2 ? 'Contested!' : h >= 0 ? `${TEAM_NAMES[h]} holds the hill` : 'Hill is free';
          tag += `<div class="hillinfo" style="color:${h === 0 || h === 1 ? colorHex(TEAM_COLORS[h]) : '#fff'}">⛰ ${who} · moves in ${s.z[4]}s</div>`;
        }
        this.set('score', `<span style="color:${colorHex(TEAM_COLORS[0])}">${TEAM_NAMES[0]} ${s.ts[0]}</span> : <span style="color:${colorHex(TEAM_COLORS[1])}">${s.ts[1]} ${TEAM_NAMES[1]}</span><small>${lim}</small>${tag}`);
      } else {
        const mine = c.roster.get(c.pid);
        let lead = 0;
        for (const r of c.roster.values()) lead = Math.max(lead, r.kills);
        this.set('score', `You ${mine ? mine.kills : 0} · Best ${lead}<small>${lim}</small>`);
      }
    }
    this.els.netwarn.classList.toggle('hidden', !c.stale);
    // kill feed expiry
    const now = performance.now();
    while (this.feed.length && now - this.feed[0].t > 6000) this.feed.shift()!.el.remove();
    // minimap @ 10 Hz
    this.miniTimer += dt;
    if (this.miniTimer > 0.1 && this.miniBg) {
      this.miniTimer = 0;
      const g = this.mini.getContext('2d')!;
      g.clearRect(0, 0, this.mini.width, this.mini.height);
      g.drawImage(this.miniBg, 0, 0);
      const k = this.miniScale;
      for (const p of players) {
        if (!(p.flags & SF_ALIVE) || p.id === c.pid) continue;
        const r = c.roster.get(p.id);
        const col = isTeamMode(c.settings?.mode) && r ? TEAM_COLORS[r.team] ?? 0xffffff : r?.color ?? 0xffffff;
        g.fillStyle = colorHex(col);
        g.fillRect(p.x * k - 2, (p.y - 22) * k - 2, 4, 4);
      }
      const z = c.latest?.z;
      if (z) {
        g.strokeStyle = z[3] === 0 || z[3] === 1 ? colorHex(TEAM_COLORS[z[3]]) : '#ffffff';
        g.lineWidth = 2;
        g.beginPath(); g.arc(z[0] * k, z[1] * k, Math.max(4, z[2] * k), 0, Math.PI * 2); g.stroke();
      }
      if (localPos) {
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(localPos.x * k, (localPos.y - 22) * k, 3.2, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke();
      }
    }
    if (this.scoreboardOpen) this.renderScoreboard(c);
  }

  lastKiller = '';

  addKill(killer: string, kc: string, victim: string, vc: string, weapon: string, hs: boolean, mine: boolean) {
    const el = document.createElement('div');
    el.className = 'kill' + (mine ? ' mine' : '');
    const icon: Record<string, string> = { pistol: '🔫', smg: '🔫', shotgun: '💥', sniper: '🎯', rocket: '🚀', grenade: '💣', melee: '👊', flamer: '🔥', laser: '⚡' };
    el.innerHTML = killer === victim
      ? `<b style="color:${vc}">${esc(victim)}</b> ☠`
      : `<b style="color:${kc}">${esc(killer)}</b> ${icon[weapon] ?? '•'}${hs ? '🎯' : ''} <b style="color:${vc}">${esc(victim)}</b>`;
    this.els.feed.appendChild(el);
    this.feed.push({ el, t: performance.now() });
    while (this.feed.length > 5) this.feed.shift()!.el.remove();
  }

  private lowOn = false;
  setLowHp(v: boolean) {
    if (v === this.lowOn) return;
    this.lowOn = v;
    this.els['hurt-flash'].classList.toggle('low', v);
  }

  private annTimer: ReturnType<typeof setTimeout> | null = null;
  announce(text: string, sub = '', small = false) {
    let el = this.root.querySelector('.announce') as HTMLElement | null;
    if (!el) { el = document.createElement('div'); el.className = 'announce'; this.root.appendChild(el); }
    el.className = 'announce' + (small ? ' small' : '');
    el.innerHTML = `<b>${esc(text)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
    void el.offsetWidth;
    el.classList.add('on');
    if (this.annTimer) clearTimeout(this.annTimer);
    this.annTimer = setTimeout(() => el!.classList.remove('on'), small ? 900 : 1800);
  }

  hurt() {
    const f = this.els['hurt-flash'];
    f.classList.remove('on');
    void f.offsetWidth;
    f.classList.add('on');
  }

  showScoreboard(v: boolean) {
    this.scoreboardOpen = v;
    this.els.scoreboard.classList.toggle('hidden', !v);
    this.cache.delete('scoreboard');
  }

  private renderScoreboard(c: ClientSession) {
    this.set('scoreboard', scoreboardHtml(c));
  }

  clearFeed() {
    this.feed.forEach((f) => f.el.remove());
    this.feed = [];
  }

  show(v: boolean) { this.root.style.display = v ? '' : 'none'; }
}

export function scoreboardHtml(c: ClientSession): string {
  const rows = [...c.roster.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const tdm = isTeamMode(c.settings?.mode);
  const table = (list: typeof rows, title = '') => `
    ${title}
    <table><tr><th></th><th>Player</th><th>K</th><th>D</th></tr>
    ${list.map((r) => `<tr class="${r.id === c.pid ? 'me' : ''} ${r.conn ? '' : 'gone'}"><td><i class="sw" style="background:${colorHex(r.color)}"></i></td><td>${esc(r.name)}${r.conn ? '' : ' (left)'}</td><td>${r.kills}</td><td>${r.deaths}</td></tr>`).join('')}
    </table>`;
  if (tdm) {
    const ts = c.latest?.ts ?? [0, 0];
    return `<div class="sb-teams">${[0, 1].map((t) => `<div>${table(rows.filter((r) => r.team === t), `<h3 style="color:${colorHex(TEAM_COLORS[t])}">${TEAM_NAMES[t]} — ${ts[t]}</h3>`)}</div>`).join('')}</div>`;
  }
  return table(rows, '<h3>Scoreboard</h3>');
}
