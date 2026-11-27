import qrcode from 'qrcode-generator';

export function qrCanvas(text: string): HTMLCanvasElement {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const scale = 6, quiet = 3;
  const c = document.createElement('canvas');
  c.width = c.height = (n + quiet * 2) * scale;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect((col + quiet) * scale, (r + quiet) * scale, scale, scale);
  return c;
}

let stream: MediaStream | null = null;

/** Ask for the camera. Doing this before creating RTCPeerConnections also makes browsers expose real LAN IPs instead of mDNS names. */
export async function getCamera(): Promise<MediaStream | null> {
  if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live')) return stream;
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    return stream;
  } catch {
    return null;
  }
}

export function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

type Detect = (src: HTMLCanvasElement) => Promise<string | null>;
let detector: Detect | null = null;

async function getDetector(): Promise<Detect> {
  if (detector) return detector;
  const BD = (window as any).BarcodeDetector;
  if (BD) {
    try {
      const formats: string[] = await BD.getSupportedFormats();
      if (formats.includes('qr_code')) {
        const d = new BD({ formats: ['qr_code'] });
        detector = async (c) => { const r = await d.detect(c); return r[0]?.rawValue ?? null; };
        return detector;
      }
    } catch { /* fall through */ }
  }
  const jsQR = (await import('jsqr')).default;
  detector = async (c) => {
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const img = g.getImageData(0, 0, c.width, c.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
  return detector;
}

/** Continuously scans the video element; resolves through onCode. Returns a stop function. */
export function startScanner(video: HTMLVideoElement, s: MediaStream, onCode: (text: string) => boolean | void): () => void {
  let running = true;
  video.srcObject = s;
  video.setAttribute('playsinline', 'true');
  video.muted = true;
  void video.play().catch(() => {});
  const canvas = document.createElement('canvas');
  const loop = async () => {
    if (!running) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const k = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * k);
      canvas.height = Math.round(video.videoHeight * k);
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        const det = await getDetector();
        const text = await det(canvas);
        if (text && running && onCode(text) !== false) { running = false; return; }
      } catch { /* keep scanning */ }
    }
    setTimeout(loop, 120);
  };
  void loop();
  return () => { running = false; video.srcObject = null; };
}
