import type { Link } from '../net/transport.ts';
import { toast } from './dom.ts';

export interface PairingHandle { close(): void }

export function hostInvite(_onLink: (l: Link) => void, onDone: () => void): PairingHandle {
  toast('LAN multiplayer arrives in the next milestone.');
  onDone();
  return { close() {} };
}

export function joinFlow(el: HTMLElement, _onLink: (l: Link) => void): PairingHandle {
  el.innerHTML = '<p class="note">LAN multiplayer arrives in the next milestone.</p>';
  return { close() {} };
}
