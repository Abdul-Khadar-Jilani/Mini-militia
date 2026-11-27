import type { Link } from './transport.ts';
import { buildSdp, decodeSignal, encodeSignal, parseSdp } from './sdp.ts';

// No STUN/TURN: devices on the same WiFi/hotspot connect over host candidates only.
const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

export class RtcLink implements Link {
  readonly kind = 'rtc' as const;
  onmessage: ((msg: string) => void) | null = null;
  onclose: (() => void) | null = null;
  open = false;
  private closed = false;
  private discoTimer: ReturnType<typeof setTimeout> | null = null;
  readonly ready: Promise<void>;
  rel: RTCDataChannel;
  unrel: RTCDataChannel;
  pc: RTCPeerConnection;

  constructor(pc: RTCPeerConnection) {
    this.pc = pc;
    // negotiated channels: both sides create them with the same ids, no in-band handshake needed
    this.rel = pc.createDataChannel('r', { negotiated: true, id: 0, ordered: true });
    this.unrel = pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const ch of [this.rel, this.unrel]) {
      ch.onmessage = (e) => { if (typeof e.data === 'string') this.onmessage?.(e.data); };
      ch.onclose = () => this.close();
    }
    this.ready = new Promise((res) => {
      const check = () => { if (this.rel.readyState === 'open' && !this.open) { this.open = true; res(); } };
      this.rel.onopen = check;
    });
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close();
      else if (s === 'disconnected') {
        if (!this.discoTimer) this.discoTimer = setTimeout(() => { if (pc.connectionState !== 'connected') this.close(); }, 6000);
      } else if (s === 'connected' && this.discoTimer) { clearTimeout(this.discoTimer); this.discoTimer = null; }
    };
  }

  send(msg: string, reliable: boolean) {
    if (!this.open) return;
    const ch = !reliable && this.unrel.readyState === 'open' ? this.unrel : this.rel;
    if (ch.readyState !== 'open') return;
    // drop unreliable traffic if the channel is congested
    if (!reliable && ch.bufferedAmount > 64 * 1024) return;
    try { ch.send(msg); } catch { /* closing */ }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try { this.pc.close(); } catch { /* */ }
    this.onclose?.();
  }
}

function waitIce(pc: RTCPeerConnection, ms = 4000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((res) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', on); res(); }
    function on() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', on);
    pc.addEventListener('icecandidate', (e) => { if (!e.candidate) done(); });
  });
}

/** Host side, step 1: create an offer code for one joiner. */
export async function createOffer(): Promise<{ link: RtcLink; code: string }> {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const link = new RtcLink(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc);
  const mini = parseSdp(pc.localDescription!.sdp, 'offer');
  if (!mini.cands.length) throw new Error('No network address found. Are you connected to WiFi or a hotspot?');
  return { link, code: encodeSignal(mini) };
}

/** Host side, step 2: apply the joiner's answer. */
export async function acceptAnswer(link: RtcLink, code: string) {
  const m = decodeSignal(code);
  if (m.type !== 'answer') throw new Error('This is an invite code – scan the code shown on your friend\'s screen after they scanned yours.');
  await link.pc.setRemoteDescription({ type: 'answer', sdp: buildSdp(m) });
}

/** Joiner side: take the host's offer, produce an answer code. */
export async function answerOffer(code: string): Promise<{ link: RtcLink; code: string }> {
  const m = decodeSignal(code);
  if (m.type !== 'offer') throw new Error('This is an answer code – scan the host\'s invite QR instead.');
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const link = new RtcLink(pc);
  await pc.setRemoteDescription({ type: 'offer', sdp: buildSdp(m) });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  const mini = parseSdp(pc.localDescription!.sdp, 'answer');
  if (!mini.cands.length) throw new Error('No network address found. Are you connected to WiFi or a hotspot?');
  return { link, code: encodeSignal(mini) };
}
