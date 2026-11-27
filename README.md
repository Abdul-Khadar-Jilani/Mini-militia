# Jetpack Skirmish

An original 2D side-view jetpack shooter for the browser. Play with up to 6 friends on the **same WiFi or phone hotspot – no internet or mobile data needed**, on phones and computers, with no app install.

**Play:** https://abdul-khadar-jilani.github.io/Mini-militia/

All art is drawn in code and all sounds are synthesized with WebAudio.

## Features

- Jetpack with fuel that recharges on the ground, running, jumping, crouching, one-way platforms
- 360° aiming · pistol, SMG, shotgun, sniper (with zoom), rocket launcher · grenades · melee
- Carry 2 weapons, swap, pick up weapons from map spawns; health packs
- Health regen after a delay, respawn timer, spawn protection
- Free-for-all and Team deathmatch · 3 maps (Sunset Quarry, Sky Towers, Deep Caverns)
- Bots (easy / medium / hard) for practice and to fill empty slots
- HUD: health, fuel, ammo, minimap, kill feed, scoreboard, match timer
- Host settings (saved on the device): mode, map, time limit, kill limit, max players, bots and their skill, allowed weapons, friendly fire, respawn time
- Installable offline app (PWA)
- LAN multiplayer over WebRTC, paired by scanning QR codes – no server, no internet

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

## Optional: host from a laptop (LAN server)

A tiny zero-dependency Node server serves the game and relays traffic over WebSocket, so no QR pairing is needed:

```bash
npx github:Abdul-Khadar-Jilani/Mini-militia      # needs internet the first time
# or, in a clone:  npm install && npm run lan
```

It prints the laptop’s LAN address (e.g. `http://192.168.1.20:3000`) and a QR code. Open it on the laptop and tap **Host game**; friends on the same WiFi/hotspot open the same address and tap **Join game**. (Plain http, so the offline-install feature isn’t available in this mode; use the GitHub Pages link for that.) Allow Node through the laptop’s firewall if asked. Port: `PORT=4000 npm run lan`.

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
