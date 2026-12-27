import QRCode from 'qrcode';

/** The display is mounted upright: 240 wide x 320 high. The picture is 1 bit per pixel (black on white = best for scanning). */
export const DEFAULT_W = 240;
export const DEFAULT_H = 320;
export const W = DEFAULT_W;
export const H = DEFAULT_H;

export type FrameData = { url: string; org: string; guest: string; balance: string; expiresAt: string; room?: string; plainDate?: boolean };

/**
 * Pack RGBA pixels into 1 bit each (1 = black), 8 pixels per byte, leftmost pixel = highest bit, row after row.
 * The threshold is a little above the middle so thin, anti-aliased text keeps its strokes on a 1-bit screen.
 */
export function packMono(rgba: ArrayLike<number>, w = DEFAULT_W, h = DEFAULT_H, threshold = 165): Uint8Array {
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

/** The biggest whole-pixel module size that fits (bigger = easier to scan). Upright: the code sits at the bottom, centred. */
export function qrLayout(modules: number, w = DEFAULT_W, h = DEFAULT_H) {
  const portrait = h >= w;
  const box = portrait ? Math.min(212, w - 16) : 212;
  const scale = Math.floor(box / modules);
  if (scale < 2) throw new Error('The link is too long to show as a QR code on this display');
  const size = modules * scale;
  return portrait
    ? { scale, size, x: Math.floor((w - size) / 2), y: h - size - 4 }
    : { scale, size, x: 6 + Math.floor((box - size) / 2), y: Math.floor((h - size) / 2) };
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

const ellipsize = (ctx: Ctx, text: string, maxW: number) => { let t = text; while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -2) + '…'; return t; };

/** Largest font size (down to minPx) at which the text fits in maxW x maxH; overflow gets an ellipsis. */
function fitLines(ctx: Ctx, text: string, maxW: number, maxH: number, startPx: number, minPx: number): { px: number; lines: string[] } {
  let px = startPx; let lines: string[] = [];
  for (;;) {
    ctx.font = `700 ${px}px ${FONT}`; lines = wrap(ctx, text, maxW);
    const rows = Math.max(1, Math.floor(maxH / (px + 3)));
    if ((lines.length <= rows && lines.every((l) => ctx.measureText(l).width <= maxW)) || px <= minPx) {
      if (lines.length > rows) { lines = lines.slice(0, rows); lines[rows - 1] += '…'; }
      return { px, lines: lines.map((l) => ellipsize(ctx, l, maxW)) };
    }
    px -= 1;
  }
}

function drawQr(ctx: Ctx, d: FrameData, w: number, h: number) {
  const qr = QRCode.create(d.url, { errorCorrectionLevel: 'L' });
  const n = qr.modules.size; const L = qrLayout(n, w, h);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) ctx.fillRect(L.x + c * L.scale, L.y + r * L.scale, L.scale, L.scale);
  return L;
}

function renderPortrait(ctx: Ctx, d: FrameData, w: number, h: number) {
  const L = drawQr(ctx, d, w, h);
  const pad = 8, inner = w - pad * 2;
  ctx.textBaseline = 'top';
  const align = (rtl: boolean, x: number) => { ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'left'; return rtl ? w - pad : x; };

  // header: KQCs on the left, the organisation on the right
  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = `700 20px ${FONT}`; ctx.fillText('KQCs', pad, 3);
  const brandW = ctx.measureText('KQCs').width, orgMax = inner - brandW - 10;
  const org = fitLines(ctx, d.org, orgMax, 16, 12, 8);
  ctx.font = `700 ${org.px}px ${FONT}`; ctx.direction = isArabic(d.org) ? 'rtl' : 'ltr'; ctx.textAlign = 'right';
  ctx.fillText(org.lines[0] ?? '', w - pad, 8);
  ctx.fillRect(pad, 27, inner, 1);

  // balance row sits just above the QR code
  const rowY = L.y - 4 - 32;
  let bp = 30;
  do { ctx.font = `700 ${bp}px ${FONT}`; bp--; } while (ctx.measureText(d.balance).width > 112 && bp > 16);
  bp++;
  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = `700 ${bp}px ${FONT}`;
  const balW = ctx.measureText(d.balance).width;
  ctx.fillText(d.balance, pad, rowY);
  ctx.font = `700 12px ${FONT}`; ctx.fillText('SAR', pad + balW + 4, rowY + bp - 13);
  const sarEnd = pad + balW + 4 + ctx.measureText('SAR').width;
  const colW = Math.max(60, w - pad - sarEnd - 6);

  // right column: the room (shortened if needed) and the expiry date. The date is never cut: it switches to shorter wording instead.
  ctx.textAlign = 'right';
  if (d.room) {
    const f = fitLines(ctx, d.room, colW, 14, 11, 9);
    ctx.font = `700 ${f.px}px ${FONT}`; ctx.direction = isArabic(d.room) ? 'rtl' : 'ltr';
    ctx.fillText(f.lines[0] ?? '', w - pad, rowY + 1);
  }
  let date = { text: d.expiresAt, px: 9 };
  search: for (const variant of d.plainDate ? [d.expiresAt] : [`until ${d.expiresAt}`, `exp ${d.expiresAt}`, d.expiresAt]) {
    for (let px = 11; px >= (variant === d.expiresAt ? 9 : 10); px--) {
      ctx.font = `700 ${px}px ${FONT}`;
      if (ctx.measureText(variant).width <= colW) { date = { text: variant, px }; break search; }
    }
  }
  ctx.font = `700 ${date.px}px ${FONT}`; ctx.direction = 'ltr';
  ctx.fillText(date.text, w - pad, rowY + 16);

  // customer name takes whatever room is left between the header and the balance
  const name = fitLines(ctx, d.guest, inner, rowY - 2 - 31, 20, 11);
  const rtl = isArabic(d.guest); ctx.font = `700 ${name.px}px ${FONT}`;
  const x = align(rtl, pad);
  name.lines.forEach((l, i) => ctx.fillText(l, x, 31 + i * (name.px + 3)));
}

function renderLandscape(ctx: Ctx, d: FrameData, w: number, h: number) {
  const L = drawQr(ctx, d, w, h);
  ctx.fillStyle = '#000';
  const colX = L.x + L.size + 10, colW = w - colX - 4;
  ctx.textBaseline = 'top';
  const block = (text: string, y: number, start: number, min: number, lines: number) => {
    const f = fitLines(ctx, text, colW, lines * (start + 3), start, min); const rtl = isArabic(text);
    ctx.font = `700 ${f.px}px ${FONT}`; ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'left';
    f.lines.forEach((l, i) => ctx.fillText(l, rtl ? colX + colW : colX, y + i * (f.px + 3)));
    return y + f.lines.length * (f.px + 3);
  };
  let y = 8;
  y = block(d.org, y, 12, 9, 1) + 5;
  y = block(d.guest, y, 17, 11, 3) + 5;
  if (d.room) block(d.room, y, 12, 9, 1);
  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = `700 9px ${FONT}`; ctx.fillText('BALANCE', colX, 140);
  let px = 30; do { ctx.font = `700 ${px}px ${FONT}`; px--; } while (ctx.measureText(d.balance).width > colW && px > 12);
  ctx.fillText(d.balance, colX, 152);
  ctx.font = `700 12px ${FONT}`; ctx.fillText('SAR', colX, 152 + px + 6);
  ctx.font = `700 9px ${FONT}`; ctx.fillText('VALID UNTIL', colX, 196);
  ctx.font = `700 12px ${FONT}`; ctx.fillText(d.expiresAt, colX, 209);
}

/** Draw the whole screen. Works with a browser canvas (and in tests with a Node canvas). */
export function renderCardFrame(ctx: Ctx, d: FrameData, w = DEFAULT_W, h = DEFAULT_H) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000';
  if (h >= w) renderPortrait(ctx, d, w, h); else renderLandscape(ctx, d, w, h);
}

/** Browser only: render and pack the frame. `preview` is a PNG you can show on screen. */
export function buildFrame(d: FrameData, w = DEFAULT_W, h = DEFAULT_H): { bmp: Uint8Array; preview: string } {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  renderCardFrame(ctx, d, w, h);
  return { bmp: packMono(ctx.getImageData(0, 0, w, h).data, w, h), preview: canvas.toDataURL('image/png') };
}

/** Shrinks a 1-bit picture for Bluetooth: XOR each row with the one above, then run-length code (PackBits). */
export function packRows(bmp: Uint8Array, rowBytes: number): Uint8Array {
  const d = bmp.map((v, i) => (i < rowBytes ? v : v ^ bmp[i - rowBytes]));
  const out: number[] = [];
  const runAt = (i: number) => { let n = 1; while (n < 128 && i + n < d.length && d[i + n] === d[i]) n++; return n; };
  for (let i = 0; i < d.length;) {
    const run = runAt(i);
    if (run >= 3) { out.push(257 - run, d[i]); i += run; continue; }
    const start = i;
    while (i < d.length && i - start < 128 && runAt(i) < 3) i++;
    out.push(i - start - 1);
    for (let j = start; j < i; j++) out.push(d[j]);
  }
  return Uint8Array.from(out);
}
