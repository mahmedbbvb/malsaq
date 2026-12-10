// Barcode reading: the browser's native BarcodeDetector when it exists,
// otherwise a locally bundled ZXing decoder. A photo of the barcode always works
// as a fallback, and the number can be typed in.

const ZXING_URL = 'vendor/zxing.min.js';
let zxingPromise = null;

function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (zxingPromise) return zxingPromise;
  zxingPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = ZXING_URL;
    s.async = true;
    s.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('zxing missing')));
    s.onerror = () => reject(new Error('zxing failed to load'));
    document.head.appendChild(s);
  });
  return zxingPromise;
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];

export async function nativeDetector() {
  if (typeof window.BarcodeDetector === 'undefined') return null;
  try {
    const supported = await window.BarcodeDetector.getSupportedFormats();
    const formats = FORMATS.filter((f) => supported.includes(f));
    if (!formats.length) return null;
    return new window.BarcodeDetector({ formats });
  } catch (err) {
    return null;
  }
}

export function cameraErrorKey(err) {
  const name = err && err.name ? err.name : '';
  if (!window.isSecureContext) return 'scan.errInsecure';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'scan.errPermission';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'scan.errNoDevice';
  if (name === 'NotReadableError') return 'scan.errNoDevice';
  return 'scan.errUnsupported';
}

export async function startStream(videoEl) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error('no mediaDevices');
    err.name = 'NotSupportedError';
    throw err;
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  videoEl.srcObject = stream;
  videoEl.setAttribute('playsinline', '');
  videoEl.muted = true;
  await videoEl.play();
  return stream;
}

export function stopStream(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

function pick(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 8 && digits.length <= 14) return digits;
  return '';
}

// One attempt against the current video frame.
export async function detectOnce(detector, videoEl, canvas) {
  if (!videoEl || videoEl.readyState < 2) return '';
  if (detector) {
    try {
      const codes = await detector.detect(videoEl);
      if (codes && codes.length) {
        for (const c of codes) {
          const value = pick(c.rawValue);
          if (value) return value;
        }
      }
      return '';
    } catch (err) {
      // fall through to ZXing below
    }
  }
  return decodeFrameWithZXing(videoEl, canvas);
}

async function decodeFrameWithZXing(videoEl, canvas) {
  let ZXing;
  try { ZXing = await loadZXing(); } catch (err) { return ''; }
  if (!canvas) return '';
  const width = Math.min(720, videoEl.videoWidth || 640);
  const scale = width / (videoEl.videoWidth || width);
  canvas.width = width;
  canvas.height = Math.round((videoEl.videoHeight || 480) * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  return decodeCanvas(ZXing, canvas);
}

function decodeCanvas(ZXing, canvas) {
  const hints = new Map();
  hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
    ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A,
    ZXing.BarcodeFormat.UPC_E, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39,
    ZXing.BarcodeFormat.ITF,
  ]);
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
  const reader = new ZXing.MultiFormatReader();
  reader.setHints(hints);
  try {
    const source = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
    const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source));
    const result = reader.decode(bitmap, hints);
    return pick(result.getText());
  } catch (err) {
    return '';
  }
}

// Read a barcode out of a still image (a photo taken with the phone camera).
export async function decodeImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image failed'));
      el.src = url;
    });

    const detector = await nativeDetector();
    if (detector) {
      try {
        const codes = await detector.detect(img);
        for (const c of codes || []) {
          const value = pick(c.rawValue);
          if (value) return value;
        }
      } catch (err) { /* fall through */ }
    }

    const ZXing = await loadZXing();
    const maxSide = 1400;
    const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * ratio);
    canvas.height = Math.round(img.naturalHeight * ratio);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let value = decodeCanvas(ZXing, canvas);
    if (value) return value;

    // Try the middle band of the photo, where the barcode usually sits.
    const band = document.createElement('canvas');
    band.width = canvas.width;
    band.height = Math.max(60, Math.round(canvas.height * 0.45));
    const bctx = band.getContext('2d', { willReadFrequently: true });
    bctx.drawImage(canvas, 0, Math.round((canvas.height - band.height) / 2), band.width, band.height, 0, 0, band.width, band.height);
    value = decodeCanvas(ZXing, band);
    return value;
  } finally {
    URL.revokeObjectURL(url);
  }
}
