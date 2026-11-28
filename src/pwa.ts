import { h, toast } from './ui/dom.ts';

let deferredPrompt: any = null;

export function initPwa() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });
  if (!('serviceWorker' in navigator)) return;
  // service workers need https or localhost (not available on the plain-http LAN server)
  if (!window.isSecureContext) return;
  if (import.meta.env.DEV) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      const offerUpdate = (w: ServiceWorker) => {
        const bar = h(`<div class="toast update">New version available <button>Update</button></div>`);
        document.body.appendChild(bar);
        bar.querySelector('button')!.onclick = () => { w.postMessage('skipWaiting'); bar.remove(); };
      };
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed') {
            if (navigator.serviceWorker.controller) offerUpdate(w);
            else toast('✅ Game saved for offline play');
          }
        });
      });
    }).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !(window as any).__swUpdateRequested) return;
      reloading = true;
      location.reload();
    });
  });
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.toast.update button')) (window as any).__swUpdateRequested = true;
  }, true);
}

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || (navigator as any).standalone === true;
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  deferredPrompt.prompt();
  const r = await deferredPrompt.userChoice.catch(() => null);
  deferredPrompt = null;
  return r?.outcome === 'accepted';
}

export function installHelpHtml(): string {
  const offline = !!navigator.serviceWorker?.controller;
  return `
    <p class="note ${offline ? 'ok' : ''}">${isStandalone() ? '✅ Running as an installed app.' : ''} ${offline ? '✅ This device has the whole game cached – it works with WiFi/data off.' : '⚠️ Not cached yet: open this page once while online (https), wait a few seconds, then it works offline.'}</p>
    ${deferredPrompt ? '<div class="row-btns" style="justify-content:center"><button class="primary" id="installBtn">📲 Install now</button></div>' : ''}
    <div class="install-cols">
      <div><h3>Android · Chrome</h3><ol class="steps">
        <li>Open the game link in <b>Chrome</b> while you have internet.</li>
        <li>Tap the <b>⋮</b> menu (top right).</li>
        <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>) → <b>Install</b>.</li>
        <li>Start it from the new home-screen icon – it opens fullscreen and works offline.</li>
      </ol></div>
      <div><h3>iPhone / iPad · Safari</h3><ol class="steps">
        <li>Open the game link in <b>Safari</b> while you have internet.</li>
        <li>Tap the <b>Share</b> button (square with ↑).</li>
        <li>Scroll down, tap <b>Add to Home Screen</b> → <b>Add</b>.</li>
        <li>Launch it from the home screen icon (fullscreen, offline).</li>
      </ol></div>
    </div>
    <h3 style="color:var(--accent);margin:14px 0 4px">Game list without QR codes (Android helper app)</h3>
    <ol class="steps">
      <li>On ONE Android phone (usually the hotspot phone) <a href="./jetpack-helper.apk" download style="color:var(--accent2)">download the helper app (APK)</a> and install it (allow “Install unknown apps” for your browser when asked).</li>
      <li>Open <b>Jetpack Skirmish Helper</b> → <b>Start server</b>. It shows an address like <b>http://192.168.43.1:3000</b> and a QR code.</li>
      <li>Everyone (Android or iPhone) joins that WiFi/hotspot and opens the address in the browser: hosted games appear in <b>Join game</b>.</li>
    </ol>
    <p class="note">Everyone who wants to play needs to do this once with internet. After that, turn on a hotspot or join the same WiFi – no mobile data needed.</p>`;
}

document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).id === 'installBtn') void promptInstall();
});
