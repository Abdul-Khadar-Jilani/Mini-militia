# Jetpack Skirmish

An original 2D side-view jetpack shooter for the browser. Play with up to 6 friends on the **same WiFi or phone hotspot – no internet or mobile data needed**, on phones and computers, with no app install.

**Play:** https://abdul-khadar-jilani.github.io/Mini-militia/

All art is drawn in code and all sounds are synthesized with WebAudio.

## Features

- Jetpack with fuel that recharges on the ground, running, jumping, crouching, one-way platforms
- 360° aiming · pistol, SMG, shotgun, sniper (zoom), rockets, flamer, laser · grenades · melee
- Carry 2 weapons, swap, pick up weapons from map spawns; health packs; power-ups (shield, speed, double damage)
- Health regen after a delay, respawn timer, spawn protection
- Modes: Free-for-all, Team deathmatch, King of the Hill
- 4 maps: Sunset Quarry, Sky Towers, Deep Caverns, Neon City
- Bots (easy / medium / hard) with pathfinding, cover grenades, weapon choice and team play
- Game feel: hit markers, damage numbers, kill streak announcements, debris, dust, low-health heartbeat
- HUD: health, fuel, ammo, power-ups, minimap, kill feed, scoreboard, match timer; post-match awards
- Quick play, helmet styles, name + colour, How to play page
- Join with a 5-letter code, a link, or the automatic list of games on your network (with internet)
- Offline: installable PWA, QR pairing, or the Android helper app / laptop server game list

## Quick start: join with a code or link (with internet)

1. Host: **Host game** → (optional) game name + 🔒 password → **Open lobby**. You get a 5-letter code, a link and a QR of the link.
2. Friends on the same WiFi: **Join game** – the game is listed automatically. Or type the code, or open the link.
3. **Start match**.

The internet is only used to introduce the devices (via free public MQTT relays: the code, game name, host name and a hashed network id are sent there). Game data flows directly between devices on your network. No camera needed.

## How to play on a hotspot

**Once, with internet (each player):**
1. Open the game link above.
2. Install it:
   - **Android (Chrome):** ⋮ menu → **Add to Home screen** / **Install app**.
   - **iPhone/iPad (Safari):** Share button → **Add to Home Screen**.
3. Open it once from the home-screen icon. The menu shows “✅ ready offline” when everything is cached.

**To play (no internet needed):**
1. One phone turns on its **hotspot** (mobile data can be off). Everyone else joins that hotspot. Or everyone joins the same WiFi.
2. Everyone opens **Jetpack Skirmish** from the home screen.
3. Host: **Host game** → pick settings → **Open lobby** → **Invite player**. A QR code appears.
4. Friend: **Join game** → allow the camera → scan the host’s QR. A new QR appears on the friend’s phone.
5. Host scans the friend’s QR (right side of the invite screen). “Player connected” ✅
6. Repeat **Invite player** for each friend (up to 6 players), then **Start match**.

Tips
- If a camera can’t scan, open “Camera trouble? Use a text code” and copy/paste the code (e.g. via Bluetooth/nearby share).
- Friends can join or re-join during a match from the host’s ☰ menu → **Invite player**. A re-joining player keeps their score.
- Some guest/public WiFi networks block devices from talking to each other. A phone hotspot always works.
- Keep the host’s screen on and the game in the foreground – the host runs the match.

## Game list with a helper device (no QR)

Browsers can't listen on the network, so an automatic list of hosted games needs one helper device running the game server on the same WiFi/hotspot. Everyone else just uses the browser.

With a helper running, everyone opens its address (e.g. `http://192.168.43.1:3000`):
- **Host game:** type a game name and an optional 🔒 password → **Open lobby**.
- **Join game:** a live list of games (name, host, mode · map, players, in lobby / in match). Tap one; enter the password if locked.
Several games can run at the same time.

**Android helper app (easiest):**
1. On ONE Android phone (usually the one sharing its hotspot), with internet, download
   https://abdul-khadar-jilani.github.io/Mini-militia/jetpack-helper.apk and install it
   (Android asks to allow “Install unknown apps” for your browser – allow it once).
2. To play (offline is fine): turn on the hotspot, open **Jetpack Skirmish Helper**, tap **Start server**.
   It shows the address (e.g. `http://192.168.43.1:3000`) and a QR code, and keeps running in the background.
3. Everyone else (Android or iPhone) joins the hotspot and opens that address. Tap **Play on this phone** in the app to play on the helper phone too.

**Android phone with Termux** (alternative, one-time setup needs internet):
1. Install **Termux** from F-Droid (the Play Store version is outdated).
2. In Termux: `pkg install nodejs` then
   `curl -LO https://abdul-khadar-jilani.github.io/Mini-militia/jetpack-lan.mjs`
3. Each time you play (offline is fine): turn on the hotspot, then in Termux run `node jetpack-lan.mjs`. It prints the address to share, plus a QR code.
4. On that phone, open `http://localhost:3000` in Chrome to play too. Keep Termux running (notification → *Acquire wakelock*).

**Laptop/PC:** install Node 18+, download the same `jetpack-lan.mjs`, run `node jetpack-lan.mjs` (or in a clone: `npm install && npm run lan`). Allow it through the firewall if asked. Other port: `PORT=4000 node jetpack-lan.mjs`.

Note: helper mode uses plain http, so the offline-install feature isn't used there (the helper serves the game itself).

## Controls

**Desktop:** A/D move · W or Space jetpack · S crouch / drop through platforms · mouse aim · click fire · right-click zoom · G grenade · Q swap · E pick up · F melee · R reload · Tab scoreboard · Esc menu

**Mobile (landscape):** left stick moves (push up to fly, down to crouch/drop) · right stick aims and fires when pushed past the threshold · buttons for zoom, grenade, melee, swap, reload · a “Pick up” button appears next to weapons · ⛶ fullscreen (Android; on iPhone use Add to Home Screen) · ☰ menu.

Control size, opacity, aim sensitivity, auto-fire threshold, render resolution and volume are in **Controls & settings**.

## Development

```bash
npm install
npm run dev          # dev server on your LAN
npm run build        # production build in dist/
npm run test:sim     # headless bot simulation on every map
npm run test:e2e     # Playwright: desktop, mobile touch, offline PWA, two-browser WebRTC pairing + rejoin
```

Tech: Vite + TypeScript + Phaser 3. The game simulation (`src/sim`) is plain TypeScript shared by the host and by client-side prediction. The host simulates at 30 Hz and is authoritative; clients send inputs, interpolate snapshots and predict their own movement. Networking sits behind a small `Link` interface (`src/net/transport.ts`) with loopback and WebRTC implementations. WebRTC uses empty `iceServers` (host candidates only); the offer/answer SDP is reduced to ICE credentials, DTLS fingerprint and candidates (~100 characters) and exchanged via QR codes.

Deployment: `.github/workflows/pages.yml` builds and publishes `dist/` to GitHub Pages on every push.
