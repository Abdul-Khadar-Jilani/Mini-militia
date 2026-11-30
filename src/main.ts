import './style.css';
import Phaser from 'phaser';
import { GameScene, type GameContext } from './game/scene.ts';
import { InputManager } from './game/input.ts';
import { Hud, scoreboardHtml } from './ui/hud.ts';
import { TouchControls } from './ui/touch.ts';
import { HostSession } from './net/host.ts';
import { ClientSession } from './net/client.ts';
import { LoopLink, type Link } from './net/transport.ts';
import { PLAYER_COLORS, colorHex, controls, hostSettings, isTouchDevice, profile, room, saveHostSettings, saveProfile, saveRoom } from './settings.ts';
import { renderControlSettings, renderHostSettings } from './ui/settingsForm.ts';
import { $, esc, h, toast } from './ui/dom.ts';
import { setVolume, sfx, unlockAudio } from './audio.ts';
import { MAP_DEFS } from './sim/maps.ts';
import { MODE_NAMES } from './sim/types.ts';
import { initPwa, installHelpHtml } from './pwa.ts';
import { hostInvite, joinFlow, type PairingHandle } from './ui/pairing.ts';
import { wsHostAcceptor, wsJoin, lanServerAvailable, lanInfo, listGames, type HostAcceptor, type GameMeta } from './net/ws.ts';
import { qrCanvas } from './ui/qr.ts';
import { HELMETS, helmetPreview } from './game/helmets.ts';
import { LobbyWatcher, OnlineHost, joinByCode, joinLink, normalizeCode } from './net/online.ts';

type Screen = 'menu' | 'setup' | 'lobby' | 'join' | 'controls' | 'install' | 'howto' | 'none';

class App {
  ui = document.getElementById('ui')!;
  game: Phaser.Game | null = null;
  gameReady: Promise<void> | null = null;
  host: HostSession | null = null;
  client: ClientSession | null = null;
  practice = false;
  input = new InputManager();
  hud: Hud;
  touch: TouchControls;
  overlay: HTMLElement | null = null;
  pairing: PairingHandle | null = null;
  wakeLock: any = null;
  inGame = false;
  lan = false; // served by the LAN server (WebSocket relay available)

  constructor() {
    this.hud = new Hud(document.body);
    this.hud.show(false);
    this.touch = new TouchControls(document.body);
    this.touch.show(false);
    this.input.bindTouch(this.touch);
    this.hud.onPause = () => this.togglePause();
    this.hud.onFullscreen = () => toggleFullscreen();
    this.input.onPause = () => { if (this.inGame) this.togglePause(); };
    this.input.onScoreboard = (v) => { if (this.inGame) this.hud.showScoreboard(v); };
    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.onResize(), 200));
    for (const ev of ['pointerdown', 'touchend', 'click']) document.addEventListener(ev, () => unlockAudio(), { capture: true });
    document.addEventListener('keydown', () => unlockAudio(), { capture: true });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.inGame) void this.keepAwake(); });
    this.applyControlSettings();
    this.showScreen('menu');
    void lanServerAvailable().then((ok) => { this.lan = ok; if (ok && this.screen === 'menu') this.showScreen('menu'); });
  }

  screen: Screen = 'menu';

  // ------------------------------------------------------------ screens
  showScreen(s: Screen) {
    this.screen = s;
    this.ui.innerHTML = '';
    this.ui.className = s === 'none' ? '' : 'screen-' + s;
    if (s === 'none') return;
    const panel = h(`<div class="panel"></div>`);
    this.ui.appendChild(panel);
    if (s === 'menu') this.menu(panel);
    else if (s === 'setup') this.setup(panel);
    else if (s === 'controls') this.controlsScreen(panel);
    else if (s === 'install') this.installScreen(panel);
    else if (s === 'howto') this.howtoScreen(panel);
    else if (s === 'lobby') this.lobbyScreen(panel);
    else if (s === 'join') this.joinScreen(panel);
  }

  private menu(p: HTMLElement) {
    p.innerHTML = `
      <div class="logo"><span class="l1">JETPACK</span><span class="l2">SKIRMISH</span></div>
      <div class="profile">
        <input id="pname" maxlength="16" value="${esc(profile.name)}" aria-label="Your name" autocomplete="off" spellcheck="false" />
        <div class="swatches">${PLAYER_COLORS.map((c) => `<button class="sw ${c === profile.color ? 'on' : ''}" data-c="${c}" style="background:${colorHex(c)}" aria-label="colour"></button>`).join('')}</div>
      </div>
      <div class="skins"></div>
      <button class="big quick" data-a="quick">⚡ Quick play</button>
      <div class="menu-btns">
        <button class="big" data-a="practice">🤖 Practice vs bots</button>
        <button class="big" data-a="host">📡 Host game</button>
        <button class="big" data-a="join">🔗 Join game</button>
      </div>
      <div class="menu-small">
        <button data-a="howto">❓ How to play</button>
        <button data-a="controls">⚙ Controls & settings</button>
        <button data-a="install">📲 Install / play offline</button>
        <button data-a="fs" class="fsbtn">⛶ Fullscreen</button>
      </div>
      ${this.lan ? `<p class="note ok">📶 Game server found – hosted games appear in <b>Join game</b>.</p>` : ''}
      <p class="foot">Same WiFi or phone hotspot · no internet needed · <span class="offline-state"></span></p>
    `;
    const name = $('#pname', p) as HTMLInputElement;
    name.oninput = () => { profile.name = name.value.trim().slice(0, 16) || 'Player'; saveProfile(); };
    p.querySelectorAll<HTMLElement>('.sw').forEach((b) => b.onclick = () => {
      profile.color = Number(b.dataset.c); saveProfile();
      p.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b));
      sfx.click();
    });
    const skins = $('.skins', p);
    const drawSkins = () => {
      skins.innerHTML = '';
      HELMETS.forEach((n, i) => {
        const b = h(`<button class="skin ${i === profile.skin ? 'on' : ''}" title="${n}" aria-label="${n} helmet"></button>`);
        b.appendChild(helmetPreview(i, colorHex(profile.color)));
        b.onclick = () => { profile.skin = i; saveProfile(); sfx.click(); drawSkins(); };
        skins.appendChild(b);
      });
    };
    drawSkins();
    p.querySelectorAll<HTMLElement>('.sw').forEach((b) => b.addEventListener('click', drawSkins));
    if (!document.fullscreenEnabled && !(document as any).webkitFullscreenEnabled) ($('.fsbtn', p).style.display = 'none');
    p.querySelectorAll<HTMLElement>('button[data-a]').forEach((b) => b.onclick = () => {
      sfx.click();
      const a = b.dataset.a;
      if (a === 'quick') this.quickPlay();
      else if (a === 'howto') this.showScreen('howto');
      else if (a === 'practice') { this.practice = true; this.showScreen('setup'); }
      else if (a === 'host') { this.practice = false; this.showScreen('setup'); }
      else if (a === 'join') this.showScreen('join');
      else if (a === 'controls') this.showScreen('controls');
      else if (a === 'install') this.showScreen('install');
      else if (a === 'fs') toggleFullscreen();
    });
    const st = $('.offline-state', p);
    st.textContent = navigator.serviceWorker?.controller ? '✅ ready offline' : 'open once online to enable offline play';
  }

  private setup(p: HTMLElement) {
    p.innerHTML = `
      <h2>${this.practice ? 'Practice vs bots' : 'Host a game'}</h2>
      ${!this.practice ? `<div class="form room-form">
        <div class="field"><label>Game name</label><input class="txt" id="rname" maxlength="32" placeholder="${esc(profile.name)}'s game" value="${esc(room.name)}" autocomplete="off"></div>
        <div class="field"><label>Password (optional) 🔒</label><input class="txt" id="rpw" maxlength="24" placeholder="none" value="${esc(room.password)}" autocomplete="off"></div>
      </div>` : ''}
      <div class="form main-form"></div>
      <div class="row-btns">
        <button data-a="back">← Back</button>
        <button class="primary" data-a="go">${this.practice ? 'Start ▶' : 'Open lobby →'}</button>
      </div>`;
    renderHostSettings($('.main-form', p), hostSettings, () => { saveHostSettings(); this.host?.updateSettings({ ...hostSettings }); this.pushMeta(); });
    const rn = p.querySelector('#rname') as HTMLInputElement | null, rp = p.querySelector('#rpw') as HTMLInputElement | null;
    if (rn && rp) {
      const upd = () => { room.name = rn.value.trim(); room.password = rp.value; saveRoom(); if (this.host) this.host.password = room.password; this.pushMeta(); };
      rn.oninput = upd; rp.oninput = upd;
    }
    $('[data-a=back]', p).onclick = () => this.showScreen(this.host ? 'lobby' : 'menu');
    $('[data-a=go]', p).onclick = () => {
      sfx.click();
      if (this.host && !this.practice) { this.host.updateSettings({ ...hostSettings }); this.showScreen('lobby'); return; }
      this.startHost();
      if (this.practice) this.host!.startMatch();
      else this.showScreen('lobby');
    };
  }

  /** One tap: random map and mode against bots, with the player's saved weapons. */
  quickPlay() {
    this.practice = true;
    const maps = MAP_DEFS.map((m) => m.id);
    const modes = ['ffa', 'ffa', 'tdm', 'koth'] as const;
    const s = { ...hostSettings, map: maps[Math.floor(Math.random() * maps.length)], mode: modes[Math.floor(Math.random() * modes.length)], timeLimit: 5, killLimit: 20, bots: 5, maxPlayers: 6 };
    this.stopSessions();
    this.host = new HostSession(s);
    const [a, b] = LoopLink.pair();
    this.host.addLink(a);
    this.attachClient(b);
    this.host.startMatch();
    toast(`${MODE_NAMES[s.mode]} · ${MAP_DEFS.find((m) => m.id === s.map)!.name}`);
  }

  private howtoScreen(p: HTMLElement) {
    p.innerHTML = `<h2>How to play</h2>
      <div class="howto">
        <section><h3>Goal</h3><p><b>Free-for-all:</b> most kills wins. <b>Team deathmatch:</b> Red vs Blue kills. <b>King of the Hill:</b> stand in the glowing hill circle; your team scores a point every second you hold it alone. The hill moves every minute – follow the arrow.</p></section>
        <section><h3>Desktop</h3><p><kbd>A</kbd>/<kbd>D</kbd> run · <kbd>W</kbd>/<kbd>Space</kbd> jetpack (fuel refills on the ground) · <kbd>S</kbd> crouch / drop through platforms · mouse aim · click fire · right-click zoom · <kbd>G</kbd> grenade · <kbd>Q</kbd> swap · <kbd>E</kbd> pick up · <kbd>F</kbd> melee · <kbd>R</kbd> reload · <kbd>Tab</kbd> scores</p></section>
        <section><h3>Phone</h3><p>Left stick: move; push up to fly, down to crouch. Right stick: aim – push to the edge to fire. Buttons: zoom 🔭, grenade 💣, melee 👊, swap ⇄, reload ⟳. Tap <b>Pick up</b> next to weapons.</p></section>
        <section><h3>Weapons</h3><p>Pistol (unlimited) · SMG · Shotgun (close) · Sniper (zoom, long) · Rockets (splash) · Flamer (very close, rapid) · Laser (instant beam). Carry two; walk over a gun you already have to take its ammo. Headshots do extra damage.</p></section>
        <section><h3>Items</h3><p>➕ Health pack (+60 HP, +1 grenade) · 🛡 Shield (absorbs damage) · ⚡ Speed (faster, less fuel use) · 2× Double damage. Health regenerates slowly after a few seconds without damage.</p></section>
        <section><h3>Playing together</h3><p><b>With internet:</b> Host game → share the 5-letter code or link; on the same WiFi the game also appears in Join game. <b>No internet:</b> pair with QR codes, or run the Helper app / laptop server and open its address.</p></section>
      </div>
      <div class="row-btns"><button class="primary" data-a="back">Got it</button></div>`;
    $('[data-a=back]', p).onclick = () => this.showScreen('menu');
  }

  private controlsScreen(p: HTMLElement) {
    p.innerHTML = `<h2>Controls & settings</h2><div class="form"></div><div class="row-btns"><button class="primary" data-a="back">Done</button></div>`;
    renderControlSettings($('.form', p), () => this.applyControlSettings());
    $('[data-a=back]', p).onclick = () => this.showScreen('menu');
  }

  private installScreen(p: HTMLElement) {
    p.innerHTML = `<h2>Install & play offline</h2>${installHelpHtml()}<div class="row-btns"><button class="primary" data-a="back">Done</button></div>`;
    $('[data-a=back]', p).onclick = () => this.showScreen('menu');
  }

  // ------------------------------------------------------------ sessions
  startHost() {
    this.stopSessions();
    this.host = new HostSession({ ...hostSettings });
    const [a, b] = LoopLink.pair();
    this.host.addLink(a);
    this.host.onchange = () => { if (this.screen === 'lobby') this.renderLobby(); this.pushMeta(); };
    this.attachClient(b);
    if (!this.practice) this.host.password = room.password;
    if (!this.lan && !this.practice) {
      const host = this.host;
      this.onlineState = 'connecting';
      OnlineHost.start(this.meta(), (link) => host.addLink(link)).then((o) => {
        if (this.host !== host) { o.close(); return; }
        this.online = o;
        o.locked = !!room.password;
        this.onlineState = 'online';
        if (this.screen === 'lobby') this.renderLobby();
      }).catch(() => { if (this.host === host) { this.onlineState = 'offline'; if (this.screen === 'lobby') this.renderLobby(); } });
    }
    if (this.lan && !this.practice) {
      wsHostAcceptor((link) => this.host?.addLink(link), this.meta()).then((acc) => { this.acceptor = acc; this.pushMeta(); }).catch((e) => toast('Game server: ' + e.message));
    }
  }

  acceptor: HostAcceptor | null = null;
  online: OnlineHost | null = null;
  onlineState: 'connecting' | 'online' | 'offline' = 'offline';
  lobbyWatcher: LobbyWatcher | null = null;
  pendingJoin = '';

  meta(): GameMeta {
    const h = this.host;
    const s = h?.settings ?? hostSettings;
    return {
      name: room.name || `${profile.name}'s game`, host: profile.name, mode: s.mode,
      map: MAP_DEFS.find((m) => m.id === s.map)?.name ?? s.map,
      players: h ? h.lobby.length : 1, max: s.maxPlayers, locked: !!room.password, playing: h?.phase === 'playing',
    };
  }

  pushMeta() {
    if (!this.host) return;
    this.acceptor?.setMeta(this.meta());
    if (this.online) { this.online.locked = !!room.password; this.online.setMeta(this.meta()); }
  }

  attachClient(link: Link, pw?: string) {
    const c = new ClientSession(link, { cid: profile.cid, name: profile.name, color: profile.color, pw, skin: profile.skin });
    this.client = c;
    c.onstate = (s) => {
      if (this.client !== c) return;
      if (s === 'playing') this.enterGame();
      else if (s === 'lobby') { this.exitGameView(); this.showScreen('lobby'); }
      else if (s === 'closed') {
        const err = c.error;
        this.leave();
        if (err) this.message('Disconnected', err);
      }
    };
    c.onlobby = () => { if (this.screen === 'lobby') this.renderLobby(); };
  }

  private lobbyScreen(p: HTMLElement) {
    p.innerHTML = `<h2>Lobby</h2><div class="lobby"></div><div class="row-btns lobby-btns"></div>`;
    this.renderLobby();
  }

  renderLobby() {
    const el = this.ui.querySelector('.lobby');
    const btns = this.ui.querySelector('.lobby-btns');
    if (!el || !btns) return;
    const isHost = !!this.host;
    const players = isHost ? this.host!.lobby : this.client?.lobbyPlayers ?? [];
    const s = isHost ? this.host!.settings : this.client?.settings;
    const mapName = MAP_DEFS.find((m) => m.id === s?.map)?.name ?? '';
    el.innerHTML = `
      <div class="lobby-info">${s ? `${MODE_NAMES[s.mode]} · ${esc(mapName)} · ${s.timeLimit ? s.timeLimit + ' min' : 'no time limit'} · ${s.killLimit ? (s.mode === 'koth' ? s.killLimit * 5 + ' points' : s.killLimit + ' kills') : 'no score limit'} · ${s.bots} bots (${s.botDifficulty})` : 'Connecting…'}</div>
      <ul class="plist">${players.map((pl) => `<li><i class="sw" style="background:${colorHex(pl.color)}"></i>${esc(pl.name)}${pl.host ? ' <small>(host)</small>' : ''}${pl.id === this.client?.pid ? ' <small>(you)</small>' : ''}${isHost && !pl.host ? ` <button class="kick" data-k="${pl.id}">✕</button>` : ''}</li>`).join('')}</ul>
      ${isHost ? `<p class="note">${players.length}/${s?.maxPlayers ?? 6} players.${this.lan ? ` Your game <b>${esc(this.meta().name)}</b>${room.password ? ' 🔒' : ''} is listed. Friends open the address below, tap <b>Join game</b> and pick it.` : ''}</p>` : `<p class="note">Waiting for the host to start the match…</p>`}
    `;
    if (isHost && !this.lan) {
      const o = this.online;
      let card: HTMLElement;
      if (o && this.onlineState === 'online') {
        const url = joinLink(o.code);
        card = h(`<div class="share">
          <div class="share-l">
            <div class="share-title">Friends join with this code</div>
            <div class="code" data-testid="join-code">${o.code}</div>
            <div class="share-link">${esc(url)}</div>
            <div class="row-btns" style="justify-content:flex-start;margin-top:6px"><button data-copy>📋 Copy link</button>${'share' in navigator ? '<button data-share>Share…</button>' : ''}</div>
            <p class="note" style="text-align:left">Same WiFi/network: it also appears automatically in their <b>Join game</b> list${room.password ? ' (🔒 password needed)' : ''}.</p>
          </div>
          <div class="share-qr qr"></div>
        </div>`);
        card.querySelector('.share-qr')!.appendChild(qrCanvas(url));
        card.querySelector<HTMLElement>('[data-copy]')!.onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast(url, 5000); } };
        card.querySelector<HTMLElement>('[data-share]')?.addEventListener('click', () => navigator.share?.({ title: 'Join my Jetpack Skirmish game', text: `Code ${o.code}`, url }).catch(() => {}));
      } else if (this.onlineState === 'connecting') {
        card = h(`<div class="share"><p class="note">Getting a join code…</p></div>`);
      } else {
        card = h(`<div class="share"><p class="note">📴 No internet, so no join code. Use <b>Offline invite (QR)</b>, or the helper app / laptop server for a game list.</p></div>`);
      }
      el.appendChild(card);
    }
    const li = lanInfo();
    if (isHost && this.lan && li) {
      const url = `http://${li.ips[0] ?? location.hostname}:${li.port}`;
      const box = h(`<div class="pair" style="margin-top:8px"><p>Address for friends on the same WiFi/hotspot: <b>${esc(url)}</b></p><div class="qr"></div></div>`);
      box.querySelector('.qr')!.appendChild(qrCanvas(url));
      el.appendChild(box);
    }
    el.querySelectorAll<HTMLElement>('.kick').forEach((b) => b.onclick = () => this.host?.kick(Number(b.dataset.k)));
    btns.innerHTML = isHost
      ? `<button data-a="leave">✕ Close</button><button data-a="settings">⚙ Settings</button>${this.lan ? '' : '<button data-a="invite">📷 Offline invite (QR)</button>'}<button class="primary" data-a="start">Start match ▶</button>`
      : `<button data-a="leave">✕ Leave</button>`;
    btns.querySelectorAll<HTMLElement>('button').forEach((b) => b.onclick = () => {
      sfx.click();
      const a = b.dataset.a;
      if (a === 'leave') { this.leave(); }
      else if (a === 'settings') { this.practice = false; this.showScreen('setup'); }
      else if (a === 'invite') this.invite();
      else if (a === 'start') this.host?.startMatch();
    });
  }

  invite() {
    if (!this.host) return;
    const host = this.host;
    this.pairing?.close();
    this.pairing = hostInvite((link) => { host.addLink(link); }, () => { this.pairing = null; this.renderLobby(); });
  }

  private joinScreen(p: HTMLElement) {
    if (this.lan) {
      p.innerHTML = `<h2>Join game</h2><ul class="glist"><li class="note">Looking for games…</li></ul><p class="note">Games hosted on this network appear here automatically.</p><div class="row-btns"><button data-a="back">← Back</button></div>`;
      let alive = true;
      $('[data-a=back]', p).onclick = () => { alive = false; this.showScreen('menu'); };
      const list = $('.glist', p);
      const join = async (id: number, locked: boolean, name: string) => {
        let pw: string | undefined;
        if (locked) {
          const v = prompt(`Password for "${name}"`);
          if (v === null) return;
          pw = v;
        }
        alive = false;
        try {
          const link = await wsJoin(id);
          this.attachClient(link, pw);
          this.showScreen('lobby');
        } catch (e) { this.showScreen('join'); this.message('Could not join', (e as Error).message); }
      };
      const refresh = async () => {
        if (!alive || this.screen !== 'join' || !list.isConnected) return;
        try {
          const games = await listGames();
          if (!alive || !list.isConnected) return;
          list.innerHTML = games.length ? games.map((g) => `
            <li><button class="game" data-id="${g.id}" data-locked="${g.locked ? 1 : 0}" data-name="${esc(g.name)}" ${g.players >= g.max ? 'disabled' : ''}>
              <b>${esc(g.name)}${g.locked ? ' 🔒' : ''}</b>
              <span>Host: ${esc(g.host)} · ${MODE_NAMES[g.mode] ?? g.mode} · ${esc(g.map)}</span>
              <span class="gp">${g.players}/${g.max}${g.playing ? ' · in match' : ' · in lobby'}</span>
            </button></li>`).join('') : '<li class="note">No games yet. Ask a friend to tap <b>Host game</b> → <b>Open lobby</b>.</li>';
          list.querySelectorAll<HTMLElement>('.game').forEach((b) => b.onclick = () => { sfx.click(); void join(Number(b.dataset.id), b.dataset.locked === '1', b.dataset.name ?? ''); });
        } catch { list.innerHTML = '<li class="note">Lost contact with the game server.</li>'; }
        setTimeout(refresh, 1500);
      };
      void refresh();
      return;
    }
    p.innerHTML = `<h2>Join game</h2>
      <h3 class="sub">Games on your network</h3>
      <ul class="glist online-list"><li class="note">Looking for games…</li></ul>
      <h3 class="sub">Have a code?</h3>
      <form class="code-row"><input class="txt code-input" maxlength="7" placeholder="ABCDE" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Join code"><button class="primary" type="submit">Join</button></form>
      <div class="status join-status"></div>
      <details class="offline-pair"><summary>📴 No internet? Pair with QR codes</summary><div class="pair-host"></div></details>
      <p class="note">With the <b>Jetpack Skirmish Helper</b> app or laptop server, open the address it shows instead.</p>
      <div class="row-btns"><button data-a="back">← Back</button></div>`;
    const stopAll = () => { this.lobbyWatcher?.stop(); this.lobbyWatcher = null; this.pairing?.close(); this.pairing = null; };
    $('[data-a=back]', p).onclick = () => { stopAll(); this.showScreen('menu'); };
    const status = $('.join-status', p);
    const input = $('.code-input', p) as HTMLInputElement;
    let busy = false;
    const go = async (code: string) => {
      if (busy) return;
      code = normalizeCode(code);
      if (code.length !== 5) { status.className = 'status err join-status'; status.textContent = 'Codes have 5 letters/numbers.'; return; }
      busy = true;
      status.className = 'status join-status';
      try {
        const r = await joinByCode(code, async (name) => prompt(`Password for "${name}"`), (t) => { status.textContent = t; });
        stopAll();
        this.attachClient(r.link, r.pw);
        this.showScreen('lobby');
      } catch (e) {
        busy = false;
        if ((e as Error).message === 'cancelled') { status.textContent = ''; return; }
        status.className = 'status err join-status';
        status.textContent = (e as Error).message;
      }
    };
    ($('.code-row', p) as HTMLFormElement).onsubmit = (e) => { e.preventDefault(); void go(input.value); };
    input.oninput = () => { const v = normalizeCode(input.value); if (v !== input.value) input.value = v; };
    // offline QR pairing only starts (and asks for the camera) when opened
    const det = $('.offline-pair', p) as HTMLDetailsElement;
    det.ontoggle = () => {
      if (det.open && !this.pairing) {
        this.pairing = joinFlow($('.pair-host', p), (link) => { stopAll(); this.attachClient(link); this.showScreen('lobby'); });
      }
    };
    // automatic list of games on the same network
    const list = $('.online-list', p);
    const w = new LobbyWatcher();
    this.lobbyWatcher = w;
    const draw = () => {
      if (!list.isConnected) return;
      const games = [...w.games.values()].sort((a, b) => a.name.localeCompare(b.name));
      if (games.length) {
        list.innerHTML = games.map((g) => `
          <li><button class="game" data-code="${esc(g.code)}" ${g.players >= g.max ? 'disabled' : ''}>
            <b>${esc(g.name)}${g.locked ? ' 🔒' : ''}</b>
            <span>Host: ${esc(g.host)} · ${MODE_NAMES[g.mode] ?? g.mode} · ${esc(g.map)}</span>
            <span class="gp">${g.players}/${g.max}${g.playing ? ' · in match' : ' · in lobby'}</span>
          </button></li>`).join('');
        list.querySelectorAll<HTMLElement>('.game').forEach((b) => b.onclick = () => { sfx.click(); void go(b.dataset.code!); });
      } else {
        list.innerHTML = `<li class="note">${w.status === 'starting' ? 'Looking for games…' : w.status === 'offline' ? '📴 No internet – enter a code or use QR pairing.' : w.status === 'nonet' ? 'Could not detect your network – use a code instead.' : 'No games on your network yet. Ask a friend to tap <b>Host game</b>.'}</li>`;
      }
    };
    w.onchange = draw;
    void w.start().then(draw);
    if (this.pendingJoin) { const c = this.pendingJoin; this.pendingJoin = ''; input.value = c; void go(c); }
  }

  // ------------------------------------------------------------ game view
  private async ensureGame() {
    if (!this.game) {
      const rs = this.renderScale();
      this.game = new Phaser.Game({
        type: Phaser.AUTO,
        parent: 'game',
        width: Math.round(window.innerWidth * rs),
        height: Math.round(window.innerHeight * rs),
        transparent: true,
        scale: { mode: Phaser.Scale.NONE, zoom: 1 / rs },
        audio: { noAudio: true },
        input: { keyboard: false, mouse: false, touch: false, gamepad: false },
        render: { antialias: true, powerPreference: 'high-performance', pixelArt: false },
        fps: { target: 60, smoothStep: true },
        banner: false,
        disableContextMenu: true,
      });
      this.gameReady = new Promise((res) => this.game!.events.once('ready', () => res()));
      this.game.scene.add('game', GameScene, false);
    }
    await this.gameReady;
  }

  renderScale(): number {
    return Math.max(0.5, Math.min(controls.quality, window.devicePixelRatio || 1));
  }

  onResize() {
    if (this.game) {
      const rs = this.renderScale();
      this.game.scale.resize(Math.round(window.innerWidth * rs), Math.round(window.innerHeight * rs));
      this.game.scale.setZoom(1 / rs);
    }
    this.touch.resize();
  }

  async enterGame() {
    const c = this.client;
    if (!c) return;
    this.closeOverlay();
    this.pairing?.close(); this.pairing = null;
    this.showScreen('none');
    await this.ensureGame();
    if (this.client !== c) return;
    this.onResize();
    const ctx: GameContext = {
      client: c, host: this.host, input: this.input, hud: this.hud,
      renderScale: () => this.renderScale(),
      onEnd: (w) => this.showEnd(w),
    };
    this.game!.scene.stop('game');
    this.game!.scene.start('game', ctx);
    this.input.detach();
    this.input.attach(document.getElementById('game')!);
    this.input.enabled = true;
    this.input.zoom = false;
    this.touch.setZoomed(false);
    this.hud.clearFeed();
    this.hud.show(true);
    this.touch.show(isTouchDevice());
    this.inGame = true;
    document.body.classList.add('ingame');
    if (isTouchDevice() && !localStorage.getItem('js.hint')) {
      try { localStorage.setItem('js.hint', '1'); } catch { /* */ }
      const tip = h(`<div class="touch-tip"><div class="tl">◀ ▶ move<br>push ▲ to fly<br>push ▼ crouch / drop</div><div class="tr">aim here<br>push to the edge to fire</div><small>tap to close</small></div>`);
      document.body.appendChild(tip);
      const rm = () => tip.remove();
      tip.addEventListener('pointerdown', rm);
      setTimeout(rm, 7000);
    }
    void this.keepAwake();
  }

  exitGameView() {
    this.inGame = false;
    document.body.classList.remove('ingame');
    this.closeOverlay();
    this.game?.scene.stop('game');
    this.input.detach();
    this.hud.show(false);
    this.hud.showScoreboard(false);
    this.touch.show(false);
    sfx.jet(false);
    this.wakeLock?.release?.().catch(() => {});
    this.wakeLock = null;
  }

  async keepAwake() {
    try { this.wakeLock = await (navigator as any).wakeLock?.request('screen'); } catch { /* not supported */ }
  }

  // ------------------------------------------------------------ overlays
  closeOverlay() {
    this.overlay?.remove();
    this.overlay = null;
    this.input.enabled = true;
  }

  openOverlay(html: string): HTMLElement {
    this.closeOverlay();
    const el = h(`<div class="overlay"><div class="panel">${html}</div></div>`);
    document.body.appendChild(el);
    this.overlay = el;
    return el;
  }

  togglePause() {
    if (this.overlay?.classList.contains('pause')) { this.closeOverlay(); return; }
    if (this.overlay) return;
    const isHost = !!this.host && !this.practice;
    const el = this.openOverlay(`
      <h2>Menu</h2>
      <div class="menu-btns">
        <button class="big primary" data-a="resume">Resume</button>
        ${isHost && !this.lan ? '<button class="big" data-a="invite">➕ Invite player</button>' : ''}
        <button class="big" data-a="score">🏆 Scoreboard</button>
        <button class="big" data-a="controls">⚙ Controls</button>
        <button class="big danger" data-a="leave">${this.host ? 'End game' : 'Leave game'}</button>
      </div>
      <p class="note">${this.practice ? 'Practice keeps running while this menu is open.' : 'The match keeps running while this menu is open.'}</p>`);
    el.classList.add('pause');
    this.input.enabled = false;
    el.querySelectorAll<HTMLElement>('button').forEach((b) => b.onclick = () => {
      sfx.click();
      const a = b.dataset.a;
      if (a === 'resume') this.closeOverlay();
      else if (a === 'invite') { this.closeOverlay(); this.invite(); }
      else if (a === 'score') { this.closeOverlay(); this.hud.showScoreboard(true); }
      else if (a === 'controls') {
        const pnl = el.querySelector('.panel')!;
        pnl.innerHTML = `<h2>Controls</h2><div class="form"></div><div class="row-btns"><button class="primary" data-a="done">Done</button></div>`;
        renderControlSettings(pnl.querySelector('.form')!, () => this.applyControlSettings());
        (pnl.querySelector('[data-a=done]') as HTMLElement).onclick = () => this.closeOverlay();
      } else if (a === 'leave') this.leave();
    });
  }

  showEnd(winner: string) {
    const c = this.client;
    if (!c) return;
    const isHost = !!this.host;
    const el = this.openOverlay(`
      <h2 class="winner">🏁 ${esc(winner)}</h2>
      <div class="awards">${awardsHtml(c)}</div>
      <div class="scoreboard-inline">${scoreboardHtml(c)}</div>
      <div class="row-btns">
        ${isHost ? `<button data-a="leave">${this.practice ? 'Main menu' : 'End game'}</button>${this.practice ? '<button data-a="setup">⚙ Settings</button>' : '<button data-a="lobby">Back to lobby</button>'}<button class="primary" data-a="again">Play again ▶</button>` : `<button data-a="leave">Leave</button><span class="note">Waiting for host…</span>`}
      </div>`);
    el.classList.add('end');
    this.input.enabled = false;
    // the roster may still be in flight; refresh the table shortly
    setTimeout(() => {
      const sb = el.querySelector('.scoreboard-inline');
      if (sb && this.client === c) { sb.innerHTML = scoreboardHtml(c); el.querySelector('.awards')!.innerHTML = awardsHtml(c); }
    }, 400);
    el.querySelectorAll<HTMLElement>('button').forEach((b) => b.onclick = () => {
      sfx.click();
      const a = b.dataset.a;
      if (a === 'again') this.host?.startMatch();
      else if (a === 'lobby') this.host?.backToLobby();
      else if (a === 'setup') { this.exitGameView(); this.showScreen('setup'); }
      else if (a === 'leave') this.leave();
    });
  }

  message(title: string, text: string) {
    const el = this.openOverlay(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row-btns"><button class="primary">OK</button></div>`);
    (el.querySelector('button') as HTMLElement).onclick = () => this.closeOverlay();
  }

  stopSessions() {
    this.online?.close(); this.online = null; this.onlineState = 'offline';
    this.pairing?.close(); this.pairing = null;
    this.acceptor?.close(); this.acceptor = null;
    if (this.client) { const c = this.client; this.client = null; c.onstate = null; c.leave(); }
    if (this.host) { this.host.close(); this.host = null; }
  }

  leave() {
    this.exitGameView();
    this.stopSessions();
    this.showScreen('menu');
  }

  applyControlSettings() {
    setVolume(controls.volume);
    this.touch.applySettings();
    if (this.inGame) this.touch.show(isTouchDevice());
    document.body.classList.toggle('show-fps', controls.showFps);
    document.body.classList.toggle('touch', isTouchDevice());
    this.onResize();
  }
}

/** Post-match awards from the roster stats. */
function awardsHtml(c: ClientSession): string {
  const rows = [...c.roster.values()].filter((r) => r.st);
  if (!rows.length) return '';
  const best = (score: (r: (typeof rows)[number]) => number, min = 0.0001) => {
    let b: (typeof rows)[number] | null = null, bs = min;
    for (const r of rows) { const v = score(r); if (v > bs || (v === bs && b === null && v >= min)) { bs = v; b = r; } }
    return b ? { r: b, v: bs } : null;
  };
  const acc = (r: (typeof rows)[number]) => (r.st![0] >= 15 ? r.st![1] / r.st![0] : 0);
  const cards = [
    ['🏆', 'Most kills', best((r) => r.kills, 1), (v: number) => `${v} kills`],
    ['🎯', 'Sharpshooter', best(acc), (v: number) => `${Math.round(v * 100)}% accuracy`],
    ['🔥', 'Longest streak', best((r) => r.st![3], 2), (v: number) => `${v} in a row`],
    ['💥', 'Most damage', best((r) => r.st![2], 1), (v: number) => `${v} damage`],
    ['🧠', 'Headhunter', best((r) => r.st![4], 1), (v: number) => `${v} headshots`],
  ] as const;
  const me = c.roster.get(c.pid);
  const mine = me?.st ? `<div class="mystats">You: <b>${me.kills}</b> kills · <b>${me.deaths}</b> deaths · <b>${me.st[0] ? Math.round((me.st[1] / me.st[0]) * 100) : 0}%</b> accuracy · <b>${me.st[2]}</b> damage · best streak <b>${me.st[3]}</b></div>` : '';
  return `<div class="award-row">${cards.filter((x) => x[2]).map(([icon, title, w, fmt]) => `<div class="award ${w!.r.id === c.pid ? 'me' : ''}"><div class="ai">${icon}</div><div class="at">${title}</div><div class="an" style="color:${colorHex(w!.r.color)}">${esc(w!.r.name)}</div><div class="av">${fmt(w!.v)}</div></div>`).join('')}</div>${mine}`;
}

function toggleFullscreen() {
  const d = document as any;
  const el = document.documentElement as any;
  if (d.fullscreenElement || d.webkitFullscreenElement) {
    (d.exitFullscreen || d.webkitExitFullscreen)?.call(d);
    return;
  }
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) { toast('Fullscreen is not available here – add the game to your home screen instead.'); return; }
  Promise.resolve(req.call(el, { navigationUI: 'hide' })).then(() => {
    (screen.orientation as any)?.lock?.('landscape').catch(() => {});
  }).catch(() => {});
}

const app = new App();
// share links: …/#join=ABCDE (on load, or pasted into an already open tab)
function joinFromHash() {
  const m = location.hash.match(/join=([A-Za-z0-9]{5})/);
  if (!m || app.inGame || app.client) return;
  history.replaceState(null, '', location.pathname + location.search);
  app.pendingJoin = normalizeCode(m[1]);
  app.lobbyWatcher?.stop();
  app.showScreen('join');
}
joinFromHash();
window.addEventListener('hashchange', joinFromHash);
(window as any).__app = app; // handy for automated tests
initPwa();
