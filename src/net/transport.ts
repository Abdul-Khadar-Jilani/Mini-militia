/**
 * A Link is one bidirectional connection between the host and a single client.
 * Implementations: loopback (host's own player), WebRTC DataChannels, WebSocket relay.
 */
export interface Link {
  readonly kind: 'loop' | 'rtc' | 'ws';
  send(msg: string, reliable: boolean): void;
  onmessage: ((msg: string) => void) | null;
  onclose: (() => void) | null;
  close(): void;
  readonly open: boolean;
}

export class LoopLink implements Link {
  readonly kind = 'loop' as const;
  onmessage: ((msg: string) => void) | null = null;
  onclose: (() => void) | null = null;
  peer!: LoopLink;
  open = true;
  send(msg: string) {
    if (this.open && this.peer.onmessage) this.peer.onmessage(msg);
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.peer.open = false;
    this.peer.onclose?.();
  }
  static pair(): [LoopLink, LoopLink] {
    const a = new LoopLink(), b = new LoopLink();
    a.peer = b; b.peer = a;
    return [a, b];
  }
}

/** Host side: something that produces new client links (WebRTC pairing, WebSocket relay). */
export interface LinkAcceptor {
  onlink: ((link: Link) => void) | null;
}
