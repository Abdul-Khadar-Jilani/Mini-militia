// Tiny MQTT 3.1.1-over-WebSocket broker for tests (stands in for the public brokers).
// Supports CONNECT (+last will), SUBSCRIBE (+/# wildcards), PUBLISH QoS0 (+retain), PING, DISCONNECT.
import http from 'node:http';
import { createHash } from 'node:crypto';

export function startBroker(port) {
  const retained = new Map();
  const clients = new Set();
  const match = (filter, topic) => {
    const f = filter.split('/'), t = topic.split('/');
    for (let i = 0; i < f.length; i++) {
      if (f[i] === '#') return true;
      if (i >= t.length || (f[i] !== '+' && f[i] !== t[i])) return false;
    }
    return f.length === t.length;
  };
  const varint = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
  const str = (s) => { const b = Buffer.from(s); return [b.length >> 8, b.length & 255, ...b]; };
  const pubPacket = (topic, payload, retain) => { const body = [...str(topic), ...Buffer.from(payload)]; return Buffer.from([0x30 | (retain ? 1 : 0), ...varint(body.length), ...body]); };
  const deliver = (topic, payload) => { for (const c of clients) if ([...c.subs].some((f) => match(f, topic))) c.send(pubPacket(topic, payload, false)); };
  const publish = (topic, payload, retain) => {
    if (retain) { if (payload.length) retained.set(topic, payload); else retained.delete(topic); }
    deliver(topic, payload);
  };

  const server = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: mqtt\r\n\r\n`);
    const c = { subs: new Set(), will: null, clean: false, send: (buf) => { const h = buf.length < 126 ? Buffer.from([0x82, buf.length]) : buf.length < 65536 ? Buffer.from([0x82, 126, buf.length >> 8, buf.length & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x82; b[1] = 127; b.writeBigUInt64BE(BigInt(buf.length), 2); return b; })(); socket.write(Buffer.concat([h, buf])); } };
    clients.add(c);
    let wsBuf = Buffer.alloc(0), mq = Buffer.alloc(0);
    const onMqtt = (type, body) => {
      const kind = type >> 4;
      if (kind === 1) { // CONNECT
        let o = 2 + body.readUInt16BE(0); o += 1; const flags = body[o]; o += 3;
        const idLen = body.readUInt16BE(o); o += 2 + idLen;
        if (flags & 4) { const tl = body.readUInt16BE(o); const topic = body.subarray(o + 2, o + 2 + tl).toString(); o += 2 + tl; const pl = body.readUInt16BE(o); c.will = { topic, payload: body.subarray(o + 2, o + 2 + pl), retain: !!(flags & 0x20) }; }
        c.send(Buffer.from([0x20, 2, 0, 0]));
      } else if (kind === 8) { // SUBSCRIBE
        const id = body.readUInt16BE(0); let o = 2; const codes = [];
        while (o < body.length) { const l = body.readUInt16BE(o); const f = body.subarray(o + 2, o + 2 + l).toString(); o += 3 + l; c.subs.add(f); codes.push(0); for (const [t, p] of retained) if (match(f, t)) c.send(pubPacket(t, p, true)); }
        c.send(Buffer.from([0x90, 2 + codes.length, id >> 8, id & 255, ...codes]));
      } else if (kind === 10) { const id = body.readUInt16BE(0); let o = 2; while (o < body.length) { const l = body.readUInt16BE(o); c.subs.delete(body.subarray(o + 2, o + 2 + l).toString()); o += 2 + l; } c.send(Buffer.from([0xb0, 2, id >> 8, id & 255])); }
      else if (kind === 3) { const tl = body.readUInt16BE(0); const topic = body.subarray(2, 2 + tl).toString(); let o = 2 + tl; if ((type >> 1) & 3) o += 2; publish(topic, body.subarray(o), !!(type & 1)); }
      else if (kind === 12) c.send(Buffer.from([0xd0, 0]));
      else if (kind === 14) { c.clean = true; socket.end(); }
    };
    socket.on('data', (d) => {
      wsBuf = Buffer.concat([wsBuf, d]);
      for (;;) {
        if (wsBuf.length < 2) break;
        let len = wsBuf[1] & 127, off = 2;
        if (len === 126) { if (wsBuf.length < 4) break; len = wsBuf.readUInt16BE(2); off = 4; } else if (len === 127) { if (wsBuf.length < 10) break; len = Number(wsBuf.readBigUInt64BE(2)); off = 10; }
        const masked = wsBuf[1] & 128; if (wsBuf.length < off + (masked ? 4 : 0) + len) break;
        let p = Buffer.from(wsBuf.subarray(off + (masked ? 4 : 0), off + (masked ? 4 : 0) + len));
        if (masked) { const m = wsBuf.subarray(off, off + 4); for (let i = 0; i < p.length; i++) p[i] ^= m[i & 3]; }
        const op = wsBuf[0] & 15; wsBuf = wsBuf.subarray(off + (masked ? 4 : 0) + len);
        if (op === 8) { socket.end(); break; }
        if (op !== 2 && op !== 0 && op !== 1) continue;
        mq = Buffer.concat([mq, p]);
        for (;;) {
          if (mq.length < 2) break;
          let l = 0, mul = 1, i = 1, ok = true;
          for (;;) { if (i >= mq.length) { ok = false; break; } const b = mq[i++]; l += (b & 127) * mul; mul *= 128; if (!(b & 128)) break; }
          if (!ok || mq.length < i + l) break;
          const type = mq[0], body = mq.subarray(i, i + l); mq = mq.subarray(i + l);
          onMqtt(type, Buffer.from(body));
        }
      }
    });
    const gone = () => { if (!clients.delete(c)) return; if (c.will && !c.clean) publish(c.will.topic, c.will.payload, c.will.retain); };
    socket.on('close', gone); socket.on('error', gone);
  });
  return new Promise((res) => server.listen(port, () => res({ close: () => { for (const s of clients) void s; server.close(); server.closeAllConnections?.(); } })));
}

if (process.argv[1] && process.argv[1].endsWith('mqtt-broker.mjs')) {
  await startBroker(Number(process.argv[2] || 1884));
  console.log('test MQTT broker on ws://localhost:' + (process.argv[2] || 1884));
}
