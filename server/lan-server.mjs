#!/usr/bin/env node
// Jetpack Skirmish LAN server: serves the built game and relays game traffic over WebSocket,
// so a laptop can host and phones just open http://<laptop-ip>:3000. No dependencies.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT || process.argv.find((a) => /^\d+$/.test(a)) || 3000);

if (!existsSync(join(DIST, 'index.html'))) {
  console.log('Building the game first (one time)…');
  const r = spawnSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0 || !existsSync(join(DIST, 'index.html'))) { console.error('Build failed. Run "npm install" then "npm run build".'); process.exit(1); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

function lanIps() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  // private ranges first
  return out.sort((a, b) => (/^(192\.168|10\.|172\.)/.test(b) ? 1 : 0) - (/^(192\.168|10\.|172\.)/.test(a) ? 1 : 0));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/lan-info') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ lan: true, ips: lanIps(), port: PORT, host: !!host }));
    return;
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = normalize(join(DIST, p));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error();
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': p.includes('/assets/') ? 'max-age=31536000' : 'no-cache' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404); res.end('not found');
  }
});

// ------------------------------------------------------------------ minimal WebSocket
class Ws {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.onmessage = null;
    this.onclose = null;
    this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.data(d));
    socket.on('close', () => this.end());
    socket.on('error', () => this.end());
  }
  data(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      let len = b1 & 127, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const masked = b1 & 128;
      const total = off + (masked ? 4 : 0) + len;
      if (this.buf.length < total) return;
      let payload = this.buf.subarray(off + (masked ? 4 : 0), total);
      if (masked) {
        const mask = this.buf.subarray(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.buf = this.buf.subarray(total);
      const op = b0 & 15, fin = b0 & 128;
      if (op === 8) { this.close(); return; }
      if (op === 9) { this.frame(10, payload); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2 || op === 0) {
        this.frags.push(payload);
        if (fin) { const msg = Buffer.concat(this.frags).toString('utf8'); this.frags = []; this.onmessage?.(msg); }
      }
    }
  }
  frame(op, payload) {
    if (this.closed) return;
    const len = payload.length;
    let head;
    if (len < 126) head = Buffer.from([128 | op, len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = 128 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = 128 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    this.socket.write(Buffer.concat([head, payload]));
  }
  send(text) { this.frame(1, Buffer.from(text, 'utf8')); }
  close() { if (!this.closed) { try { this.frame(8, Buffer.alloc(0)); } catch { /* */ } this.socket.end(); } this.end(); }
  end() { if (this.closed) return; this.closed = true; this.onclose?.(); }
}

// ------------------------------------------------------------------ relay (one host, many clients)
let host = null;
const clients = new Map();
let nextId = 1;

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) { socket.destroy(); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const ws = new Ws(socket);
  if (url.searchParams.get('role') === 'host') {
    if (host) host.close();
    host = ws;
    console.log('Host connected');
    for (const id of clients.keys()) ws.send(JSON.stringify({ join: id }));
    ws.onmessage = (m) => {
      let msg; try { msg = JSON.parse(m); } catch { return; }
      const c = clients.get(msg.to);
      if (!c) return;
      if (msg.kick) c.close(); else if (typeof msg.d === 'string') c.send(msg.d);
    };
    ws.onclose = () => {
      if (host !== ws) return;
      host = null;
      console.log('Host left');
      for (const c of clients.values()) { c.send(JSON.stringify({ t: 'err', msg: 'Host left the game.' })); c.close(); }
      clients.clear();
    };
  } else {
    if (!host) { ws.send(JSON.stringify({ t: 'err', msg: 'No game is hosted yet. Ask the host to tap "Host game" first.' })); setTimeout(() => ws.close(), 200); return; }
    const id = nextId++;
    clients.set(id, ws);
    host.send(JSON.stringify({ join: id }));
    console.log(`Player connected (#${id})`);
    ws.onmessage = (m) => host?.send(JSON.stringify({ from: id, d: m }));
    ws.onclose = () => { clients.delete(id); host?.send(JSON.stringify({ leave: id })); };
  }
});

function terminalQr(text) {
  try {
    const qrcode = createRequire(import.meta.url)('qrcode-generator');
    const qr = qrcode(0, 'L'); qr.addData(text); qr.make();
    const n = qr.getModuleCount();
    const dark = (r, c) => r >= 0 && c >= 0 && r < n && c < n && qr.isDark(r, c);
    const lines = [];
    for (let r = -2; r < n + 2; r += 2) {
      let line = '';
      for (let c = -2; c < n + 2; c++) {
        const t = dark(r, c), b = dark(r + 1, c);
        line += t && b ? ' ' : t ? '▄' : b ? '▀' : '█';
      }
      lines.push('  ' + line);
    }
    return lines.join('\n');
  } catch { return ''; }
}

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIps();
  const url = `http://${ips[0] || 'localhost'}:${PORT}`;
  console.log('\n  Jetpack Skirmish LAN server is running\n');
  console.log(`  On this computer:   http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  On phones (same WiFi/hotspot):  http://${ip}:${PORT}`);
  console.log('\n  Scan with a phone camera:\n');
  console.log(terminalQr(url));
  console.log('\n  1) Open the address on this computer (or any device) and tap "Host game".');
  console.log('  2) Everyone else opens the same address and taps "Join game".\n');
});
