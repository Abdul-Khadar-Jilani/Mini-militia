// End-to-end tests with Playwright (uses the pre-installed Chromium).
// Usage: npm run build && npm run test:e2e
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const PORT = 4180;
const URL = `http://localhost:${PORT}/`;
const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const failures = [];
const check = (cond, msg) => { console.log((cond ? '  ✔ ' : '  ✘ ') + msg); if (!cond) failures.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitServer() {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) return; } catch { /* */ } await sleep(200); }
  throw new Error('preview server did not start');
}

const browser = await (async () => { await waitServer(); return chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); })();

async function page(opts = {}, name = 'p') {
  const ctx = await browser.newContext({ permissions: ['camera'], ...opts });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(URL);
  if (opts.storage) await p.evaluate((s) => { localStorage.setItem('js.profile', s); }, opts.storage);
  if (opts.storage) await p.reload();
  await p.fill('#pname', name);
  return p;
}

try {
  // ------------------------------------------------------------------ 1. desktop practice
  console.log('Desktop practice vs bots');
  {
    const p = await page({ viewport: { width: 1280, height: 720 } }, 'Desk');
    await p.click('[data-a=practice]');
    await p.click('[data-a=go]');
    await p.waitForFunction(() => window.__app.client?.latest);
    await p.mouse.move(1000, 300);
    await p.keyboard.down('KeyD'); await p.mouse.down();
    await sleep(1500);
    await p.mouse.up(); await p.keyboard.up('KeyD');
    const st = await p.evaluate(() => { const a = window.__app; const me = a.host.world.players.get(a.client.pid); return { tick: a.host.world.tick, n: a.host.world.players.size, mag: me.slots[0].mag, fps: a.game.loop.actualFps }; });
    check(st.tick > 30, `simulation running (tick ${st.tick})`);
    check(st.n === 4, `1 human + 3 bots (${st.n})`);
    check(st.mag < 12, `firing consumed ammo (mag ${st.mag})`);
    check(p.errors.length === 0, 'no page errors ' + p.errors.join('; '));
    await p.screenshot({ path: `${OUT}/desktop.png` });
    await p.context().close();
  }

  // ------------------------------------------------------------------ 2. mobile touch
  console.log('Mobile landscape with touch controls');
  {
    const p = await page({ ...devices['Pixel 7 landscape'], permissions: [] }, 'Mob');
    await p.tap('[data-a=practice]');
    await p.tap('[data-a=go]');
    await p.waitForFunction(() => window.__app.client?.latest);
    await sleep(500);
    const vp = p.viewportSize();
    const x0 = await p.evaluate(() => window.__app.client.localPos()?.x ?? 0);
    const dir = await p.evaluate(() => (window.__app.client.localPos().x < window.__app.client.map.width / 2 ? 1 : -1));
    await p.evaluate(({ width: w, height: h, dir }) => {
      const fire = (el, type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      const L = document.querySelector('.tzone-left'), R = document.querySelector('.tzone-right');
      fire(L, 'pointerdown', 11, 150, h - 80); fire(L, 'pointermove', 11, 150 + dir * 70, h - 80);
      fire(R, 'pointerdown', 12, w - 150, h - 90); fire(R, 'pointermove', 12, w - 80, h - 90);
    }, { ...vp, dir });
    await sleep(1200);
    const st = await p.evaluate(() => { const a = window.__app; const me = a.host.world.players.get(a.client.pid); return { x: a.client.localPos()?.x ?? 0, mx: me.lastInput.mx, mag: me.slots[0].mag, touch: getComputedStyle(document.querySelector('.touch-root')).display, scrollY: window.scrollY }; });
    check(st.touch !== 'none', 'touch controls visible');
    check(st.mx * dir > 0.5 && Math.abs(st.x - x0) > 15, `left stick moves player (input ${st.mx.toFixed(2)}, ${Math.round(x0)} → ${Math.round(st.x)})`);
    check(st.mag < 12, `right stick past threshold auto-fires (mag ${st.mag})`);
    await p.screenshot({ path: `${OUT}/mobile.png` });
    await p.setViewportSize({ width: vp.height, height: vp.width });
    await sleep(200);
    check(await p.evaluate(() => getComputedStyle(document.getElementById('rotate')).display !== 'none'), 'portrait shows rotate prompt');
    check(p.errors.length === 0, 'no page errors ' + p.errors.join('; '));
    await p.context().close();
  }

  // ------------------------------------------------------------------ 3. offline
  console.log('Offline PWA');
  {
    const p = await page({ viewport: { width: 900, height: 420 } }, 'Off');
    await p.evaluate(() => navigator.serviceWorker.ready);
    await sleep(1000);
    await p.context().setOffline(true);
    await p.reload();
    check(await p.evaluate(() => !!navigator.serviceWorker.controller), 'page served by service worker');
    await p.click('[data-a=practice]');
    await p.click('[data-a=go]');
    await p.waitForFunction(() => window.__app.host?.world?.tick > 30, null, { timeout: 10000 }).then(() => check(true, 'game runs offline'), () => check(false, 'game runs offline'));
    await p.context().close();
  }

  // ------------------------------------------------------------------ 4. WebRTC QR pairing (codes pasted programmatically)
  console.log('LAN multiplayer over WebRTC');
  {
    const host = await page({ viewport: { width: 1100, height: 650 } }, 'Hosty');
    const join = await page({ viewport: { width: 900, height: 420 } }, 'Joiner');
    const pairOnce = async (j) => {
      await host.click('[data-a=invite]').catch(async () => { await host.click('.hbtn[data-a=pause]'); await host.click('[data-a=invite]'); });
      await host.waitForSelector('.code-out', { state: 'attached', timeout: 15000 });
      const offer = await host.$eval('.code-out', (t) => t.value);
      await j.click('[data-a=join]');
      await j.click('.offline-pair summary');
      await j.waitForSelector('.pair-host .code-in', { state: 'attached', timeout: 15000 });
      await j.$eval('.pair-host details', (d) => (d.open = true));
      await j.fill('.pair-host .code-in', offer);
      await j.click('[data-use]');
      await j.waitForSelector('.code-out', { state: 'attached', timeout: 15000 });
      const answer = await j.$eval('.code-out', (t) => t.value);
      await host.$$eval('.pairing details', (ds) => ds.forEach((d) => (d.open = true)));
      await host.fill('.code-in', answer);
      await host.click('[data-use]');
      await host.waitForSelector('[data-done]', { timeout: 20000 });
      await host.click('[data-done]');
      return { offer, answer };
    };
    await host.click('[data-a=host]');
    await host.click('[data-a=go]');
    const { offer, answer } = await pairOnce(join);
    check(offer.length < 300 && answer.length < 300, `signaling codes are QR-sized (${offer.length}/${answer.length} chars)`);
    await sleep(300);
    check((await host.$eval('.plist', (e) => e.textContent)).includes('Joiner'), 'joiner appears in host lobby');
    await host.click('[data-a=start]');
    await join.waitForFunction(() => window.__app.client.state === 'playing' && window.__app.client.me?.alive, null, { timeout: 10000 });
    const x0 = await join.evaluate(() => window.__app.client.localPos().x);
    await join.keyboard.down('KeyD'); await sleep(1000); await join.keyboard.up('KeyD'); await sleep(400);
    const r = await join.evaluate(() => { const c = window.__app.client; return { pid: c.pid, x: c.localPos().x, ping: c.ping }; });
    const hx = await host.evaluate((pid) => window.__app.host.world.players.get(pid).move.x, r.pid);
    check(Math.abs(r.x - x0) > 50, `joiner moved (${Math.round(x0)} → ${Math.round(r.x)})`);
    check(Math.abs(hx - r.x) < 4, `host-authoritative position matches prediction (host ${Math.round(hx)} vs client ${Math.round(r.x)})`);
    await join.screenshot({ path: `${OUT}/joiner.png` });
    // disconnect + rejoin with the same identity mid-match
    const storage = await join.evaluate(() => localStorage.getItem('js.profile'));
    await host.evaluate((pid) => { window.__app.host.world.players.get(pid).kills = 3; }, r.pid);
    await join.context().close();
    await host.waitForFunction((pid) => window.__app.host.world.players.get(pid)?.connected === false, r.pid, { timeout: 15000 }).then(() => check(true, 'host notices disconnect'), () => check(false, 'host notices disconnect'));
    const join2 = await page({ viewport: { width: 900, height: 420 }, storage }, 'Joiner');
    await host.keyboard.press('Escape');
    await pairOnce(join2);
    await join2.waitForFunction(() => window.__app.client.state === 'playing' && window.__app.client.latest, null, { timeout: 10000 });
    const back = await host.evaluate((pid) => { const p = window.__app.host.world.players.get(pid); return p && { conn: p.connected, kills: p.kills }; }, r.pid);
    check(!!back && back.conn && back.kills === 3, 'rejoin restores same player and score mid-match');
    check(host.errors.length === 0 && join2.errors.length === 0, 'no page errors ' + host.errors.concat(join2.errors).join('; '));
    await host.context().close(); await join2.context().close();
  }
  // ------------------------------------------------------------------ 5. LAN game server (single-file Termux build): game list + passwords
  // ------------------------------------------------------------------ 4b. online join: code, link and automatic list (local stand-in for the public MQTT brokers)
  console.log('Online join: code, link, network list');
  {
    const { startBroker } = await import('./mqtt-broker.mjs');
    const broker = await startBroker(1884);
    const Q = '?brokers=ws://localhost:1884&net=testnet';
    const mk = async (n, hash = '') => {
      const c = await browser.newContext({ viewport: { width: 1100, height: 650 } });
      await c.addInitScript(() => { window.__camCalls = 0; const md = navigator.mediaDevices; if (md) { const g = md.getUserMedia.bind(md); md.getUserMedia = (...a) => { window.__camCalls++; return g(...a); }; } });
      await c.addInitScript((name) => { if (!localStorage.getItem('js.profile')) localStorage.setItem('js.profile', JSON.stringify({ name, color: 3447003, cid: name + Math.random() })); }, n);
      const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message));
      await p.goto(URL + Q + hash); // a share link opens as a fresh page
      return p;
    };
    const host = await mk('DeskHost');
    await host.click('[data-a=host]');
    await host.fill('#rname', 'Laptop party');
    await host.fill('#rpw', '');
    await host.click('[data-a=go]');
    await host.waitForSelector('[data-testid=join-code]', { timeout: 10000 });
    const code = (await host.$eval('[data-testid=join-code]', (e) => e.textContent)).trim();
    check(/^[A-Z0-9]{5}$/.test(code), `host gets a 5-character join code (${code})`);
    // 1) join by opening the share link
    const a = await mk('LinkJoiner', `#join=${code}`);
    await host.waitForFunction(() => document.querySelector('.plist')?.textContent.includes('LinkJoiner'), null, { timeout: 15000 }).then(() => check(true, 'opening the share link joins the game'), () => check(false, 'opening the share link joins the game'));
    // 2) join from the automatic "games on your network" list
    const b = await mk('ListJoiner');
    await b.click('[data-a=join]');
    await b.waitForSelector('.online-list .game', { timeout: 10000 }).catch(() => {});
    const listed = await b.$$eval('.online-list .game', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    check(listed.some((t) => t.includes('Laptop party') && t.includes('Host: DeskHost') && t.includes('2/')), 'game appears in the network list with name, host and players: ' + listed.join(' | '));
    await b.click('.online-list .game');
    await host.waitForFunction(() => document.querySelector('.plist')?.textContent.includes('ListJoiner'), null, { timeout: 15000 }).then(() => check(true, 'tapping the listed game joins it'), () => check(false, 'tapping the listed game joins it'));
    check(await a.evaluate(() => window.__camCalls) === 0 && await b.evaluate(() => window.__camCalls) === 0, 'no camera permission requested for code/link/list joining');
    // 3) locked game joined by typing the code
    const h2 = await mk('LockHost');
    await h2.click('[data-a=host]');
    await h2.fill('#rname', 'Locked one'); await h2.fill('#rpw', 'pw9');
    await h2.click('[data-a=go]');
    await h2.waitForSelector('[data-testid=join-code]', { timeout: 10000 });
    const code2 = (await h2.$eval('[data-testid=join-code]', (e) => e.textContent)).trim();
    const c = await mk('CodeJoiner');
    await c.click('[data-a=join]');
    c.once('dialog', (d) => d.accept('pw9'));
    await c.fill('.code-input', code2.toLowerCase());
    await c.click('.code-row button');
    await h2.waitForFunction(() => document.querySelector('.plist')?.textContent.includes('CodeJoiner'), null, { timeout: 15000 }).then(() => check(true, 'typed code + password joins a locked game'), () => check(false, 'typed code + password joins a locked game'));
    // match over the online-introduced connection
    await host.click('[data-a=start]');
    const ok = await a.waitForFunction(() => window.__app.client?.state === 'playing' && window.__app.client.me?.alive, null, { timeout: 10000 }).then(() => true, () => false);
    check(ok, 'match runs between code-joined players');
    // closing the lobby removes it from the list
    await host.context().close();
    await sleep(800);
    const d = await mk('Late');
    await d.click('[data-a=join]');
    await sleep(2500);
    const after = await d.$$eval('.online-list .game', (els) => els.map((e) => e.textContent));
    check(!after.some((t) => t.includes('Laptop party')) && after.some((t) => t.includes('Locked one')), 'closed games disappear from the list');
    const errs = [a, b, c, d, h2].flatMap((x) => x.errors);
    check(errs.length === 0, 'no page errors ' + errs.join('; '));
    for (const x of [a, b, c, d, h2]) await x.context().close();
    // no internet: host gets a clear message instead of a code
    const off = await browser.newContext({ viewport: { width: 1000, height: 600 } });
    const op = await off.newPage();
    await op.goto(URL + '?brokers=ws://localhost:1&net=testnet');
    await op.click('[data-a=host]'); await op.click('[data-a=go]');
    const offMsg = await op.waitForFunction(() => document.querySelector('.share')?.textContent.includes('No internet'), null, { timeout: 12000 }).then(() => true, () => false);
    check(offMsg, 'without internet the lobby explains how to invite offline');
    await off.close();
    broker.close();
  }

  // Same browser test against the Node server (Termux/laptop) and the Java server used by the Android helper app.
  const javaClasses = process.env.HELPER_CLASSES; // set by `npm run test:helper` after compiling the Java server
  const servers = [['Node single-file server', 'node', ['dist/jetpack-lan.mjs', '3190'], 3190]];
  if (javaClasses) servers.push(['Android helper (Java) server', 'java', ['-cp', javaClasses, 'com.jetpackskirmish.helper.HelperServer', 'dist', '3191'], 3191]);
  for (const [label, cmd, args, port] of servers) {
  console.log(`LAN game list – ${label}`);
  {
    const lan = spawn(cmd, args, { stdio: 'ignore' });
    await sleep(cmd === 'java' ? 2500 : 1200);
    const base = `http://localhost:${port}`;
    const mk = async (n) => { const c = await browser.newContext({ viewport: { width: 1000, height: 560 } }); const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); await p.goto(base + '/'); await p.waitForSelector('.note.ok', { timeout: 5000 }).catch(() => {}); await p.fill('#pname', n); return p; };
    const hostGame = async (p, name, pw) => {
      await p.click('[data-a=host]');
      await p.fill('#rname', name); await p.fill('#rpw', pw);
      await p.click('[data-a=go]');
    };
    const h1 = await mk('Ali'); const h2 = await mk('Sara'); const j = await mk('Phone');
    check(await h1.$('.note.ok') !== null, 'page detects the game server');
    await hostGame(h1, 'Ali room', '');
    await hostGame(h2, 'Secret base', 'pw123');
    await sleep(500);
    await j.click('[data-a=join]');
    await j.waitForSelector('.glist .game', { timeout: 5000 });
    await sleep(1800);
    const items = await j.$$eval('.glist .game', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    check(items.length === 2, `both hosted games listed (${items.length})`);
    check(items.some((t) => t.includes('Secret base 🔒') && t.includes('Host: Sara')), 'list shows name, host and lock: ' + items.join(' | '));
    check(items.some((t) => t.includes('Free-for-all') && /1\/\d/.test(t)), 'list shows mode, map and players');
    // wrong password
    j.once('dialog', (d) => d.accept('nope'));
    await j.click('.game[data-name="Secret base"]');
    await j.waitForSelector('.overlay', { timeout: 5000 });
    check((await j.$eval('.overlay', (e) => e.textContent)).includes('Wrong password'), 'wrong password is rejected');
    await j.click('.overlay button');
    // right password
    await j.click('[data-a=join]');
    await j.waitForSelector('.glist .game', { timeout: 5000 });
    j.once('dialog', (d) => d.accept('pw123'));
    await j.click('.game[data-name="Secret base"]');
    await sleep(1200);
    check((await h2.$eval('.plist', (e) => e.textContent)).includes('Phone'), 'correct password joins the locked game');
    await h2.click('[data-a=start]');
    const ok = await j.waitForFunction(() => window.__app.client.state === 'playing' && window.__app.client.me?.alive, null, { timeout: 10000 }).then(() => true, () => false);
    check(ok, 'match runs over the game server');
    const games = await (await fetch(base + '/games')).json();
    check(games.find((g) => g.name === 'Secret base')?.players === 2 && games.find((g) => g.name === 'Secret base')?.playing, 'list updates players and "in match"');
    await h1.context().close();
    await sleep(500);
    check((await (await fetch(base + '/games')).json()).length === 1, 'closed game disappears from the list');
    check(h2.errors.length + j.errors.length === 0, 'no page errors');
    await h2.context().close(); await j.context().close();
    lan.kill();
  }
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
  console.error(e);
} finally {
  await browser.close();
  server.kill();
}
console.log(failures.length ? `\n${failures.length} FAILED` : '\nALL PASSED');
process.exit(failures.length ? 1 : 0);
