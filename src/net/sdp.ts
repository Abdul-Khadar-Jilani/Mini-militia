import LZString from 'lz-string';

/**
 * Squeezes a data-channel-only SDP down to what is needed to rebuild it:
 * ICE credentials, DTLS fingerprint, DTLS role and host candidates.
 * Format before compression:  J|<O|A>|<setup>|<ufrag>|<pwd>|<fpAlg>|<fpBase64>|<cand>;<cand>...
 */
export interface MiniSdp {
  type: 'offer' | 'answer';
  setup: string;
  ufrag: string;
  pwd: string;
  fpAlg: string;
  fp: string; // hex with colons
  cands: string[]; // "ip port"
}

const SETUPS = ['actpass', 'active', 'passive'];

function hexToB64(hex: string): string {
  const bytes = hex.split(':').map((x) => parseInt(x, 16));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=+$/, '');
}
function b64ToHex(b64: string): string {
  const s = atob(b64);
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0'));
  return out.join(':');
}

export function parseSdp(sdp: string, type: 'offer' | 'answer'): MiniSdp {
  const get = (re: RegExp) => (sdp.match(re) || [])[1] || '';
  const fpLine = get(/a=fingerprint:([^\r\n]+)/);
  const [fpAlg, fp] = fpLine.split(' ');
  const cands: string[] = [];
  const seen = new Set<string>();
  for (const line of sdp.split(/\r?\n/)) {
    const m = line.match(/^a=candidate:\S+ (\d) (udp|UDP) \d+ (\S+) (\d+) typ host/);
    if (!m || m[1] !== '1') continue;
    const key = `${m[3]} ${m[4]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cands.push(key);
  }
  // prefer private IPv4, then mDNS names, then IPv6; keep it QR-sized
  const rank = (c: string) => (/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(c) ? 0 : /^\d+\.\d+\.\d+\.\d+ /.test(c) ? 1 : c.includes('.local') ? 2 : 3);
  cands.sort((a, b) => rank(a) - rank(b));
  return { type, setup: get(/a=setup:(\w+)/) || (type === 'offer' ? 'actpass' : 'active'), ufrag: get(/a=ice-ufrag:(\S+)/), pwd: get(/a=ice-pwd:(\S+)/), fpAlg: fpAlg || 'sha-256', fp: fp || '', cands: cands.slice(0, 5) };
}

export function buildSdp(m: MiniSdp): string {
  const lines = [
    'v=0',
    `o=- ${Math.floor(Math.random() * 1e15)} 2 IN IP4 127.0.0.1`,
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
  ];
  m.cands.forEach((c, i) => {
    const [ip, port] = c.split(' ');
    lines.push(`a=candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${ip} ${port} typ host generation 0`);
  });
  lines.push('a=end-of-candidates');
  lines.push(`a=ice-ufrag:${m.ufrag}`, `a=ice-pwd:${m.pwd}`, 'a=ice-options:trickle', `a=fingerprint:${m.fpAlg} ${m.fp}`, `a=setup:${m.setup}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144');
  return lines.join('\r\n') + '\r\n';
}

export function encodeSignal(m: MiniSdp): string {
  const raw = ['J', m.type === 'offer' ? 'O' : 'A', SETUPS.indexOf(m.setup), m.ufrag, m.pwd, m.fpAlg === 'sha-256' ? '' : m.fpAlg, hexToB64(m.fp), m.cands.map((c) => c.replace(' ', ',')).join(';')].join('|');
  const z = LZString.compressToEncodedURIComponent(raw);
  return z.length + 1 < raw.length ? 'Z' + z : raw;
}

export function decodeSignal(code: string): MiniSdp {
  let raw = code.trim();
  if (raw.startsWith('Z')) raw = LZString.decompressFromEncodedURIComponent(raw.slice(1)) || '';
  const p = raw.split('|');
  if (p.length < 8 || p[0] !== 'J' || (p[1] !== 'O' && p[1] !== 'A')) throw new Error('That is not a Jetpack Skirmish code.');
  return {
    type: p[1] === 'O' ? 'offer' : 'answer',
    setup: SETUPS[Number(p[2])] ?? 'actpass',
    ufrag: p[3], pwd: p[4], fpAlg: p[5] || 'sha-256', fp: b64ToHex(p[6]),
    cands: p[7] ? p[7].split(';').map((c) => c.replace(',', ' ')) : [],
  };
}
