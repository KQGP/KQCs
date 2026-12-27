/**
 * The short code inside a card's QR, for the cashier only. It is not a link: a phone camera that reads it can't
 * open the card or save it. "Replace QR" (a new qrVersion) makes old codes stop working.
 */
import crypto from 'crypto';

const sign = (walletId: string, qrVersion: number) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET!).update(`scan:${walletId}:${qrVersion}`).digest().subarray(0, 10);

export function scanCode(walletId: string, qrVersion: number): string {
  return 'KQ.' + Buffer.concat([Buffer.from(walletId.replace(/-/g, ''), 'hex'), sign(walletId, qrVersion)]).toString('base64url');
}

/** The card a scanned code names, plus a check against that card's current QR version. Null if it isn't one of ours. */
export function readScanCode(code: string): { walletId: string; matches: (qrVersion: number) => boolean } | null {
  if (!/^KQ\.[A-Za-z0-9_-]{35}$/.test(code)) return null;
  const b = Buffer.from(code.slice(3), 'base64url');
  const walletId = b.subarray(0, 16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  return { walletId, matches: (v) => crypto.timingSafeEqual(b.subarray(16), sign(walletId, v)) };
}
