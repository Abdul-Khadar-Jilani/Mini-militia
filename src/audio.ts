// All sounds are synthesized with WebAudio – no audio files.
import { controls } from './settings.ts';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let jetGain: GainNode | null = null;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = controls.volume;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // looping jetpack hiss
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7;
    jetGain = ctx.createGain(); jetGain.gain.value = 0;
    src.connect(bp).connect(jetGain).connect(master);
    src.start();
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

export function setVolume(v: number) {
  if (master) master.gain.value = v;
}

function noise(dur: number, freq: number, q: number, vol: number, type: BiquadFilterType = 'lowpass', sweepTo = 0, delay = 0) {
  if (!ctx || !master || !noiseBuf) return;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5, dur + 0.05);
}

function tone(freq: number, dur: number, vol: number, type: OscillatorType = 'square', slideTo = 0, delay = 0) {
  if (!ctx || !master) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

let lastShot = 0;
export const sfx = {
  shot(weapon: string, vol = 1) {
    if (!ctx || vol < 0.03) return;
    const now = ctx.currentTime;
    if (now - lastShot < (weapon === 'flamer' ? 0.06 : 0.025)) return; // avoid stacking
    lastShot = now;
    switch (weapon) {
      case 'pistol': noise(0.12, 2600, 1, 0.5 * vol, 'lowpass', 500); tone(420, 0.06, 0.12 * vol, 'square', 120); break;
      case 'smg': noise(0.08, 3200, 1, 0.35 * vol, 'lowpass', 700); tone(300, 0.04, 0.08 * vol, 'square', 140); break;
      case 'shotgun': noise(0.3, 1800, 0.8, 0.8 * vol, 'lowpass', 200); tone(110, 0.15, 0.25 * vol, 'sawtooth', 50); break;
      case 'sniper': noise(0.45, 5000, 0.6, 0.7 * vol, 'lowpass', 300); tone(900, 0.1, 0.15 * vol, 'sawtooth', 150); break;
      case 'flamer': noise(0.09, 700, 0.8, 0.22 * vol, 'bandpass', 300); break;
      case 'laser': tone(1800, 0.18, 0.12 * vol, 'sawtooth', 220); tone(900, 0.12, 0.08 * vol, 'square', 3000); break;
      case 'rocket': noise(0.5, 900, 1.5, 0.5 * vol, 'bandpass', 2400); tone(180, 0.35, 0.12 * vol, 'sawtooth', 420); break;
    }
  },
  boom(vol = 1) { noise(0.9, 1200, 0.7, 1.0 * vol, 'lowpass', 60); tone(70, 0.6, 0.5 * vol, 'sine', 30); },
  hit() { tone(1400, 0.05, 0.12, 'square', 900); },
  hurt() { tone(220, 0.15, 0.2, 'sawtooth', 90); },
  kill() { tone(660, 0.08, 0.15, 'square'); tone(990, 0.12, 0.15, 'square', 0, 0.08); },
  death() { tone(400, 0.5, 0.25, 'triangle', 60); },
  power() { [660, 880, 1320].forEach((f, i) => tone(f, 0.1, 0.13, 'triangle', 0, i * 0.06)); },
  pickup() { tone(520, 0.07, 0.15, 'triangle'); tone(780, 0.1, 0.15, 'triangle', 0, 0.07); },
  reload() { tone(300, 0.04, 0.1, 'square'); tone(500, 0.05, 0.1, 'square', 0, 0.25); },
  empty() { tone(1600, 0.02, 0.08, 'square'); },
  throw() { noise(0.15, 1500, 2, 0.2, 'bandpass', 600); },
  melee() { noise(0.12, 900, 3, 0.35, 'bandpass', 300); },
  spawn() { tone(300, 0.2, 0.1, 'sine', 900); },
  click() { tone(800, 0.03, 0.08, 'triangle'); },
  streak(level: number) { const base = 440 + level * 80; [0, 1, 2].forEach((i) => tone(base * (1 + i * 0.26), 0.12, 0.13, 'square', 0, i * 0.07)); },
  heartbeat() { tone(60, 0.12, 0.35, 'sine', 40); tone(55, 0.12, 0.3, 'sine', 35, 0.18); },
  land(v = 1) { noise(0.08, 500, 1, 0.12 * v, 'lowpass', 150); },
  headshot() { tone(1800, 0.05, 0.12, 'square', 1200); tone(2400, 0.06, 0.1, 'square', 0, 0.04); },
  end() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.2, 0.15, 'triangle', 0, i * 0.12)); },
  jet(on: boolean) {
    if (!ctx || !jetGain) return;
    jetGain.gain.setTargetAtTime(on ? 0.18 : 0, ctx.currentTime, 0.05);
  },
};
