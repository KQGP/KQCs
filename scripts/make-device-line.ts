// Writes one "show" command exactly as the website would, plus the hash of the picture bytes. Used by the firmware test.
import fs from 'fs';
import { packMono, toBase64, W, H } from '../src/lib/cardframe';
const rgba = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, black = ((x * 7 + y * 13) % 5 === 0) || x === 0 || y === H - 1 || (x >> 3) === 20;
  rgba[i] = rgba[i + 1] = rgba[i + 2] = black ? 0 : 255; rgba[i + 3] = 255;
}
const bmp = packMono(rgba);
let h = 2166136261 >>> 0; for (const b of bmp) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
fs.writeFileSync('/tmp/device-line.txt', JSON.stringify({ cmd: 'show', seq: 7, bmp: toBase64(bmp), url: 'https://kqcs.example.com/pass/abc.def' }) + '\n');
console.log(h.toString(16).padStart(8, '0'), bmp.length);
