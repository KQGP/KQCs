import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { verifyPassToken } from '@/lib/tokens';
import { currentDevice, deviceCards, keepDevice, saveCard } from '@/lib/customer-device';
export const dynamic = 'force-dynamic';

// Public. Holding the card link is the credential, exactly as holding its QR code is.
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const raw = String(b.token ?? '').trim();
  const m = raw.match(/\/pass\/([^/?#\s]+)/);
  const token = m ? m[1] : raw;
  const parsed = await verifyPassToken(token);
  const w = parsed ? await prisma.guestWallet.findUnique({ where: { passToken: token } }) : null;
  const live = !!w && w.status !== 'EXPIRED' && w.stopReason !== 'CANCELLED' && w.expiresAt.getTime() > Date.now();
  const dev = live ? await saveCard(w.id, w.qrVersion, req.headers.get('user-agent') ?? '') : await currentDevice();
  const phones = live ? await prisma.deviceCard.count({ where: { walletId: w.id, qrVersion: w.qrVersion } }) : 0;
  const res = NextResponse.json({ phones, saved: live, count: dev ? (await deviceCards(dev.id)).length : 0 });
  if (dev) keepDevice(res, dev.key);
  return res;
}

/** The "My coupons" page asks this every few seconds, so closed cards leave it without a reload. */
export async function GET() {
  const dev = await currentDevice();
  return NextResponse.json({ cards: dev ? await deviceCards(dev.id) : [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(req: Request) {
  const { walletId } = await req.json().catch(() => ({}));
  const dev = await currentDevice();
  if (dev && typeof walletId === 'string') await prisma.deviceCard.deleteMany({ where: { deviceId: dev.id, walletId: { equals: walletId } } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
