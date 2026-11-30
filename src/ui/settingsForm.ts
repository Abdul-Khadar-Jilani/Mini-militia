import { MAP_DEFS } from '../sim/maps.ts';
import type { MatchSettings } from '../sim/types.ts';
import { WEAPON_IDS, WEAPONS, type WeaponId } from '../sim/weapons.ts';
import { controls, saveControls } from '../settings.ts';
import { esc } from './dom.ts';

type Opt = [string | number, string];

function seg(name: string, label: string, opts: Opt[], value: string | number) {
  return `<div class="field"><label>${label}</label><div class="seg" data-name="${name}">${opts
    .map(([v, l]) => `<button type="button" data-v="${v}" class="${String(v) === String(value) ? 'on' : ''}">${esc(l)}</button>`)
    .join('')}</div></div>`;
}

/** Renders the host settings form (identical on mobile and desktop) and keeps `s` in sync. */
export function renderHostSettings(el: HTMLElement, s: MatchSettings, onChange: () => void) {
  const draw = () => {
    el.innerHTML = `
      ${seg('mode', 'Mode', [['ffa', 'Free-for-all'], ['tdm', 'Team deathmatch'], ['koth', 'King of the Hill']], s.mode)}
      <div class="field"><label>Map</label><div class="seg maps" data-name="map">${MAP_DEFS.map((m) => `<button type="button" data-v="${m.id}" class="${m.id === s.map ? 'on' : ''}" style="--a:#${m.theme.sky[0].toString(16).padStart(6, '0')};--b:#${m.theme.sky[1].toString(16).padStart(6, '0')}">${esc(m.name)}</button>`).join('')}</div></div>
      ${seg('timeLimit', 'Time limit', [[0, 'None'], [3, '3 min'], [5, '5 min'], [10, '10 min'], [15, '15 min']], s.timeLimit)}
      ${seg('killLimit', s.mode === 'koth' ? 'Score limit (hill points = ×5)' : 'Kill limit', [[0, 'None'], [10, '10'], [20, '20'], [30, '30'], [50, '50']], s.killLimit)}
      ${seg('maxPlayers', 'Max players', [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']], s.maxPlayers)}
      ${seg('bots', 'Bots (fill empty slots)', [[0, '0'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], s.bots)}
      ${seg('botDifficulty', 'Bot skill', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], s.botDifficulty)}
      <div class="field"><label>Allowed weapons</label><div class="seg multi" data-name="weapons">${WEAPON_IDS.map((w) => `<button type="button" data-v="${w}" class="${s.weapons.includes(w) ? 'on' : ''}">${WEAPONS[w].name}</button>`).join('')}</div></div>
      ${seg('friendlyFire', 'Friendly fire (teams)', [['false', 'Off'], ['true', 'On']], String(s.friendlyFire))}
      ${seg('respawnTime', 'Respawn time', [[1, '1s'], [3, '3s'], [5, '5s'], [8, '8s'], [10, '10s']], s.respawnTime)}
    `;
  };
  draw();
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button[data-v]') as HTMLElement | null;
    if (!b) return;
    const segEl = b.parentElement as HTMLElement;
    const name = segEl.dataset.name as keyof MatchSettings;
    const v = b.dataset.v!;
    if (name === 'weapons') {
      const w = v as WeaponId;
      const set = new Set(s.weapons);
      if (set.has(w)) { if (set.size > 1) set.delete(w); } else set.add(w);
      s.weapons = WEAPON_IDS.filter((x) => set.has(x));
    } else if (name === 'mode' || name === 'map' || name === 'botDifficulty') (s as any)[name] = v;
    else if (name === 'friendlyFire') s.friendlyFire = v === 'true';
    else (s as any)[name] = Number(v);
    draw();
    onChange();
  };
}

function slider(name: string, label: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string) {
  return `<div class="field"><label>${label} <output>${fmt(value)}</output></label><input type="range" data-name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></div>`;
}

/** Control / device settings (saved per device). */
export function renderControlSettings(el: HTMLElement, onChange: () => void) {
  const pct = (v: number) => Math.round(v * 100) + '%';
  el.innerHTML = `
    ${seg('touch', 'Touch controls', [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], controls.touch)}
    ${slider('size', 'Control size', 0.7, 1.5, 0.05, controls.size, pct)}
    ${slider('opacity', 'Control opacity', 0.15, 1, 0.05, controls.opacity, pct)}
    ${slider('aimSens', 'Aim sensitivity (touch)', 0.3, 2, 0.05, controls.aimSens, pct)}
    ${slider('fireThreshold', 'Auto-fire threshold (touch)', 0.3, 0.95, 0.05, controls.fireThreshold, pct)}
    ${slider('quality', 'Render resolution', 0.6, 2, 0.05, controls.quality, (v) => v.toFixed(2) + '×')}
    ${slider('volume', 'Volume', 0, 1, 0.05, controls.volume, pct)}
    ${seg('showFps', 'Show FPS', [['false', 'Off'], ['true', 'On']], String(controls.showFps))}
    <p class="note">Desktop: A/D move · W/Space jetpack · S crouch/drop · mouse aim · click fire · right-click zoom · G grenade · Q swap · E pick up · F melee · R reload · Tab scores · Esc menu</p>
  `;
  el.oninput = (e) => {
    const inp = e.target as HTMLInputElement;
    if (inp.type !== 'range') return;
    (controls as any)[inp.dataset.name!] = Number(inp.value);
    const out = inp.parentElement!.querySelector('output')!;
    const n = Number(inp.value);
    out.textContent = inp.dataset.name === 'quality' ? n.toFixed(2) + '×' : Math.round(n * 100) + '%';
    saveControls();
    onChange();
  };
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button[data-v]') as HTMLElement | null;
    if (!b) return;
    const name = (b.parentElement as HTMLElement).dataset.name!;
    const v = b.dataset.v!;
    if (name === 'touch') controls.touch = v as typeof controls.touch;
    if (name === 'showFps') controls.showFps = v === 'true';
    b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    saveControls();
    onChange();
  };
}
