/**
 * Minimal MQTT 3.1.1 client over WebSocket (QoS 0, retained messages, last will).
 * Used only to introduce devices to each other (matchmaking); game traffic never goes through it.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

function varint(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 128;
    out.push(b);
  } while (n > 0);
  return out;
}

function str(s: string): number[] {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
}

function packet(type: number, body: number[]): Uint8Array {
  return new Uint8Array([type, ...varint(body.length), ...body]);
}

export interface Will { topic: string; payload: string; retain: boolean }

export class MqttClient {
  private ws: WebSocket | null = null;
  private buf = new Uint8Array(0);
  private pid = 1;
  private ping: ReturnType<typeof setInterval> | null = null;
  private subs = new Set<string>();
  connected = false;
  closed = false;
  onmessage: ((topic: string, payload: string) => void) | null = null;
  onstatus: (() => void) | null = null;
  readonly url: string;
  private will: Will | null;
  private retryMs = 2000;

  constructor(url: string, will: Will | null = null) {
    this.url = url;
    this.will = will;
    this.open();
  }

  private open() {
    if (this.closed) return;
    let ws: WebSocket;
    try { ws = new WebSocket(this.url, ['mqtt']); } catch { this.retry(); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      const id = 'js-' + Math.random().toString(36).slice(2, 12);
      let flags = 0x02; // clean session
      const payload = [...str(id)];
      if (this.will) {
        flags |= 0x04 | (this.will.retain ? 0x20 : 0);
        payload.push(...str(this.will.topic), ...str(this.will.payload));
      }
      ws.send(packet(0x10, [...str('MQTT'), 4, flags, 0, 30, ...payload]));
    };
    ws.onmessage = (e) => this.data(new Uint8Array(e.data as ArrayBuffer));
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      if (this.ping) clearInterval(this.ping);
      this.ping = null;
      if (was) this.onstatus?.();
      this.retry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private retry() {
    if (this.closed) return;
    setTimeout(() => this.open(), this.retryMs);
    this.retryMs = Math.min(15000, this.retryMs * 1.6);
  }

  private data(chunk: Uint8Array) {
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf); b.set(chunk, this.buf.length);
    this.buf = b;
    for (;;) {
      if (this.buf.length < 2) return;
      let len = 0, mul = 1, i = 1;
      for (;;) {
        if (i >= this.buf.length) return;
        const d = this.buf[i++];
        len += (d & 127) * mul;
        mul *= 128;
        if (!(d & 128)) break;
      }
      if (this.buf.length < i + len) return;
      const type = this.buf[0];
      const body = this.buf.subarray(i, i + len);
      this.buf = this.buf.slice(i + len);
      this.handle(type, body);
    }
  }

  private handle(type: number, body: Uint8Array) {
    const kind = type >> 4;
    if (kind === 2) { // CONNACK
      if (body[1] !== 0) return;
      this.connected = true;
      this.retryMs = 2000;
      for (const t of this.subs) this.sendSub(t);
      this.ping = setInterval(() => this.ws?.readyState === 1 && this.ws.send(new Uint8Array([0xc0, 0])), 20000);
      this.onstatus?.();
    } else if (kind === 3) { // PUBLISH
      const tl = (body[0] << 8) | body[1];
      const topic = dec.decode(body.subarray(2, 2 + tl));
      let off = 2 + tl;
      if ((type >> 1) & 3) off += 2; // QoS > 0 has a packet id
      this.onmessage?.(topic, dec.decode(body.subarray(off)));
    }
  }

  private sendSub(topic: string) {
    const id = this.pid++ & 0xffff || 1;
    this.ws?.send(packet(0x82, [id >> 8, id & 255, ...str(topic), 0]));
  }

  subscribe(topic: string) {
    this.subs.add(topic);
    if (this.connected) this.sendSub(topic);
  }

  unsubscribe(topic: string) {
    this.subs.delete(topic);
    if (!this.connected) return;
    const id = this.pid++ & 0xffff || 1;
    this.ws?.send(packet(0xa2, [id >> 8, id & 255, ...str(topic)]));
  }

  publish(topic: string, payload: string, retain = false) {
    if (!this.connected || this.ws?.readyState !== 1) return false;
    this.ws.send(packet(0x30 | (retain ? 1 : 0), [...str(topic), ...enc.encode(payload)]));
    return true;
  }

  close() {
    this.closed = true;
    if (this.ping) clearInterval(this.ping);
    try { if (this.ws?.readyState === 1) this.ws.send(new Uint8Array([0xe0, 0])); } catch { /* */ }
    try { this.ws?.close(); } catch { /* */ }
  }
}

/** Several public brokers at once: publish to all, receive from any, drop duplicates. */
export class MultiBroker {
  clients: MqttClient[];
  onmessage: ((topic: string, payload: string) => void) | null = null;
  onstatus: (() => void) | null = null;
  private seen = new Map<string, number>();

  constructor(urls: string[], will: Will | null = null) {
    this.clients = urls.map((u) => new MqttClient(u, will));
    for (const c of this.clients) {
      c.onmessage = (t, p) => {
        const key = t + '\n' + p;
        const now = Date.now();
        const last = this.seen.get(key);
        this.seen.set(key, now);
        if (this.seen.size > 500) for (const [k, v] of this.seen) if (now - v > 30000) this.seen.delete(k);
        if (last && now - last < 4000 && !t.includes('/net/')) return; // same message from another broker
        this.onmessage?.(t, p);
      };
      c.onstatus = () => this.onstatus?.();
    }
  }

  get connected(): boolean { return this.clients.some((c) => c.connected); }
  subscribe(t: string) { for (const c of this.clients) c.subscribe(t); }
  unsubscribe(t: string) { for (const c of this.clients) c.unsubscribe(t); }
  publish(t: string, p: string, retain = false): boolean {
    let ok = false;
    for (const c of this.clients) ok = c.publish(t, p, retain) || ok;
    return ok;
  }
  close() { for (const c of this.clients) c.close(); }

  /** Resolves when at least one broker is connected (or rejects after ms). */
  ready(ms = 6000): Promise<void> {
    if (this.connected) return Promise.resolve();
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.onstatus = prev; rej(new Error('No internet connection to the matchmaking service.')); }, ms);
      const prev = this.onstatus;
      this.onstatus = () => { prev?.(); if (this.connected) { clearTimeout(t); this.onstatus = prev; res(); } };
    });
  }
}
