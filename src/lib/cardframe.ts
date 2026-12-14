import QRCode from 'qrcode';

/** What the ESP32 display shows: 320 x 240, one bit per pixel (black on white = best for scanning). */
export const W = 320;
export const H = 240;

export type FrameData = { url: string; org: string; guest: string; balance: string; expiresAt: string; room?: string };

/**
 * Pack RGBA pixels into 1 bit each (1 = black), 8 pixels per byte, leftmost pixel = highest bit, row after row.
 * The threshold is a little above the middle so thin, anti-aliased text keeps its strokes on a 1-bit screen.
 */
export function packMono(rgba: ArrayLike<number>, w = W, h = H, threshold = 165): Uint8Array {
  const rowBytes = w >> 3;
  const out = new Uint8Array(rowBytes * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    if (rgba[i + 3] > 127 && lum < threshold) out[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return out;
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...Array.from(b.subarray(i, i + 0x8000)));
  return btoa(s);
}

/** Pick the biggest whole-pixel module size that fits (bigger = easier to scan). */
export function qrLayout(modules: number) {
  const box = 212; // pixels reserved for the code; the rest of the screen stays white around it
  const scale = Math.floor(box / modules);
  if (scale < 2) throw new Error('The link is too long to show as a QR code on this display');
  const size = modules * scale;
  return { scale, size, x: 6 + Math.floor((box - size) / 2), y: Math.floor((H - size) / 2) };
}

type Ctx = CanvasRenderingContext2D;
const FONT = '"Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif';
const isArabic = (s: string) => /[\u0600-\u06FF]/.test(s);

function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const lines: string[] = []; let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const test = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(test).width <= maxW || !cur) cur = test; else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Draw the whole screen. Works with a browser canvas (and in tests with a Node canvas). */
export function renderCardFrame(ctx: Ctx, d: FrameData) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';

  const qr = QRCode.create(d.url, { errorCorrectionLevel: 'L' });
  const n = qr.modules.size; const L = qrLayout(n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) ctx.fillRect(L.x + c * L.scale, L.y + r * L.scale, L.scale, L.scale);

  // right-hand column
  const colX = L.x + L.size + 10, colW = W - colX - 4;
  ctx.textBaseline = 'top';
  const put = (text: string, y: number, startPx: number, minPx: number, maxLines: number) => {
    const rtl = isArabic(text);
    let px = startPx, lines: string[] = [];
    for (;;) {
      ctx.font = `700 ${px}px ${FONT}`; lines = wrap(ctx, text, colW);
      if ((lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= colW)) || px <= minPx) break;
      px -= 1;
    }
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += '…'; }
    lines = lines.map((l) => { let t = l; while (t.length > 1 && ctx.measureText(t).width > colW) t = t.slice(0, -2) + '…'; return t; });
    ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
    lines.forEach((l, i) => ctx.fillText(l, rtl ? colX + colW : colX, y + i * (px + 3)));
    return y + lines.length * (px + 3);
  };
  const label = (text: string, y: number) => { ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = `700 9px ${FONT}`; ctx.fillText(text, colX, y); };

  let y = 8;
  y = put(d.org, y, 12, 9, 1) + 5;
  y = put(d.guest, y, 17, 11, 3) + 5;
  if (d.room) put(d.room, y, 12, 9, 1);

  label('BALANCE', 140);
  let px = 30;
  do { ctx.font = `700 ${px}px ${FONT}`; px--; } while (ctx.measureText(d.balance).width > colW && px > 12);
  ctx.direction = 'ltr'; ctx.textAlign = 'left';
  ctx.fillText(d.balance, colX, 152);
  ctx.font = `700 12px ${FONT}`; ctx.fillText('SAR', colX, 152 + px + 6);
  label('VALID UNTIL', 196);
  ctx.font = `700 12px ${FONT}`; ctx.fillText(d.expiresAt, colX, 209);
}

/** Browser only: render and pack the frame. `preview` is a PNG you can show on screen. */
export function buildFrame(d: FrameData): { bmp: Uint8Array; preview: string } {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  renderCardFrame(ctx, d);
  return { bmp: packMono(ctx.getImageData(0, 0, W, H).data), preview: canvas.toDataURL('image/png') };
}
