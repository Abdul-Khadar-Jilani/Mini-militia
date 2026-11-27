import type { Link } from '../net/transport.ts';
import { type RtcLink, acceptAnswer, answerOffer, createOffer } from '../net/rtc.ts';
import { getCamera, qrCanvas, startScanner, stopCamera } from './qr.ts';
import { $, h, toast } from './dom.ts';
import { decodeSignal } from '../net/sdp.ts';

function validCode(text: string, want: 'offer' | 'answer', root: HTMLElement): boolean {
  try {
    const m = decodeSignal(text);
    if (m.type !== want) { setStatus(root, want === 'answer' ? 'That is your own invite code – scan the code on your friend\'s screen.' : 'That is an answer code – scan the host\'s invite QR.', 'err'); return false; }
    return true;
  } catch { return false; }
}
import { sfx } from '../audio.ts';

export interface PairingHandle { close(): void }

const HINT = 'Make sure both devices are on the same WiFi or hotspot (mobile data can stay off). Some public/guest WiFi blocks devices from seeing each other – a phone hotspot always works.';

function codeTools(code: string): string {
  return `<details><summary>Camera trouble? Use a text code</summary>
    <textarea readonly class="code-out">${code}</textarea>
    <div class="row-btns" style="justify-content:center"><button data-copy>Copy</button>${'share' in navigator ? '<button data-share>Share…</button>' : ''}</div>
  </details>`;
}

function wireCodeTools(root: HTMLElement, code: string) {
  root.querySelector<HTMLElement>('[data-copy]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); toast('Copied'); } catch {
      const ta = root.querySelector('.code-out') as HTMLTextAreaElement; ta.select(); document.execCommand('copy'); toast('Copied');
    }
  });
  root.querySelector<HTMLElement>('[data-share]')?.addEventListener('click', () => { navigator.share?.({ text: code }).catch(() => {}); });
}

function setStatus(root: HTMLElement, text: string, cls = '') {
  const s = root.querySelector('.status') as HTMLElement;
  if (s) { s.className = 'status ' + cls; s.innerHTML = text; }
}

/** Host: one invite = one QR offer + scanning one answer. */
export function hostInvite(onLink: (l: Link) => void, onDone: () => void): PairingHandle {
  const ov = h(`<div class="overlay pairing"><div class="panel"><h2>Invite a player</h2><div class="pair"><div class="status">Preparing camera & network…</div></div><div class="row-btns"><button data-close>Close</button></div></div></div>`);
  document.body.appendChild(ov);
  const pair = $('.pair', ov);
  let stopScan: (() => void) | null = null;
  let link: RtcLink | null = null;
  let connected = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const close = () => {
    if (closed) return;
    closed = true;
    stopScan?.(); stopCamera();
    if (timer) clearTimeout(timer);
    if (link && !connected) link.close();
    ov.remove();
    onDone();
  };
  $('[data-close]', ov).onclick = close;

  const start = async () => {
    // camera first: needed for scanning and it unlocks real LAN IPs in candidate gathering
    const cam = await getCamera();
    if (closed) return;
    let offer: { link: RtcLink; code: string };
    try { offer = await createOffer(); } catch (e) { setStatus(pair, (e as Error).message, 'err'); return; }
    if (closed) { offer.link.close(); return; }
    link = offer.link;
    pair.innerHTML = `
      <div class="pair-cols">
        <div><p><span class="stepno">1</span>Your friend taps <b>Join game</b> and scans this:</p><div class="qr"></div>${codeTools(offer.code)}</div>
        <div><p><span class="stepno">2</span>Then scan the code that appears on <b>their</b> screen:</p>
          ${cam ? '<video></video>' : '<p class="status err">Camera not available – use the text codes.</p>'}
          <details ${cam ? '' : 'open'}><summary>Paste their code instead</summary><textarea class="code-in" placeholder="Paste answer code"></textarea><div class="row-btns" style="justify-content:center"><button class="primary" data-use>Connect</button></div></details>
        </div>
      </div>
      <div class="status">Waiting for your friend…</div>`;
    $('.qr', pair).appendChild(qrCanvas(offer.code));
    wireCodeTools(pair, offer.code);
    const useAnswer = async (code: string): Promise<boolean> => {
      try {
        await acceptAnswer(link!, code);
      } catch (e) { setStatus(pair, (e as Error).message, 'err'); return false; }
      stopScan?.(); stopScan = null;
      sfx.pickup();
      setStatus(pair, 'Connecting…');
      timer = setTimeout(() => { if (!connected) setStatus(pair, 'Could not connect. ' + HINT, 'err'); }, 15000);
      return true;
    };
    $('[data-use]', pair).onclick = () => { const v = ($('.code-in', pair) as HTMLTextAreaElement).value.trim(); if (v) void useAnswer(v); };
    if (cam) {
      stopScan = startScanner($('video', pair) as HTMLVideoElement, cam, (text) => {
        if (!validCode(text, 'answer', pair)) return false;
        void useAnswer(text);
        return true;
      });
    }
    await link.ready;
    if (closed) return;
    connected = true;
    if (timer) clearTimeout(timer);
    stopScan?.(); stopCamera();
    onLink(link);
    sfx.spawn();
    pair.innerHTML = `<p class="status ok" style="font-size:1.2rem">✅ Player connected!</p><div class="row-btns" style="justify-content:center"><button data-again>➕ Invite another</button><button class="primary" data-done>Done</button></div>`;
    $('[data-done]', pair).onclick = close;
    $('[data-again]', pair).onclick = () => { connected = false; link = null; pair.innerHTML = '<div class="status">Preparing…</div>'; void start(); };
  };
  void start();
  return { close };
}

/** Joiner: scan the host's offer, show our answer, wait for the connection. */
export function joinFlow(el: HTMLElement, onLink: (l: Link) => void): PairingHandle {
  let closed = false;
  let stopScan: (() => void) | null = null;
  let link: RtcLink | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const close = () => {
    closed = true;
    stopScan?.(); stopCamera();
    if (timer) clearTimeout(timer);
    link?.close();
  };

  const start = async () => {
    el.innerHTML = `<div class="pair"><div class="status">Starting camera…</div></div>`;
    const cam = await getCamera();
    if (closed) return;
    el.innerHTML = `<div class="pair">
      <p><span class="stepno">1</span>Scan the <b>invite QR</b> on the host's screen<br><small class="note">(host: Host game → Open lobby → Invite player)</small></p>
      ${cam ? '<video></video>' : '<p class="status err">Camera not available (allow camera access, or use a text code below).</p>'}
      <details ${cam ? '' : 'open'}><summary>Paste the host's code instead</summary><textarea class="code-in" placeholder="Paste invite code"></textarea><div class="row-btns" style="justify-content:center"><button class="primary" data-use>Use code</button></div></details>
      <div class="status"></div></div>`;
    const pair = $('.pair', el);
    let busy = false;
    const useOffer = async (code: string): Promise<boolean> => {
      if (busy) return true;
      busy = true;
      let ans: { link: RtcLink; code: string };
      try { ans = await answerOffer(code); } catch (e) { busy = false; setStatus(pair, (e as Error).message, 'err'); return false; }
      if (closed) { ans.link.close(); return true; }
      stopScan?.(); stopScan = null;
      stopCamera();
      link = ans.link;
      sfx.pickup();
      pair.innerHTML = `<p><span class="stepno">2</span>Now let the host scan <b>this</b> code:</p><div class="qr"></div>${codeTools(ans.code)}<div class="status">Waiting for the host to scan…</div><div class="row-btns" style="justify-content:center"><button data-restart>↺ Start over</button></div>`;
      $('.qr', pair).appendChild(qrCanvas(ans.code));
      wireCodeTools(pair, ans.code);
      $('[data-restart]', pair).onclick = () => { link?.close(); link = null; if (timer) clearTimeout(timer); void start(); };
      timer = setTimeout(() => { if (!link?.open) setStatus(pair, 'Still not connected. ' + HINT, 'err'); }, 45000);
      await link.ready;
      if (closed) return true;
      if (timer) clearTimeout(timer);
      const l = link;
      link = null; // ownership passes to the session
      onLink(l);
      return true;
    };
    ($('[data-use]', pair)).onclick = () => { const v = ($('.code-in', pair) as HTMLTextAreaElement).value.trim(); if (v) void useOffer(v); };
    if (cam) {
      stopScan = startScanner($('video', pair) as HTMLVideoElement, cam, (text) => {
        if (!validCode(text, 'offer', pair)) return false;
        void useOffer(text);
        return true;
      });
    }
  };
  void start();
  return { close };
}
