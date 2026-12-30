import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/db';
import { terminalGuard } from '@/lib/auth';
import { appUrl } from '@/lib/brand';
export const dynamic = 'force-dynamic';

const LIFE_SECONDS = 180;

export async function POST(req: Request) {
  const g = await terminalGuard(req); if (g.res) return g.res;
  const { amount, till } = await req.json().catch(() => ({}));
  const text = String(amount ?? '');
  if (!/^\d{1,5}(\.\d{0,2})?$/.test(text) || !(Number(text) > 0)) return NextResponse.json({ error: 'Invalid amount' }, { status: 400 });
  const code = crypto.randomBytes(16).toString('base64url');
  // Void any link this till left open (reload, crash, lost connection) before making the new one.
  const tillId = typeof till === 'string' && /^[\w-]{8,64}$/.test(till) ? till : null;
  if (tillId) await prisma.paymentRequest.updateMany({ where: { restaurantId: g.r.id, tillId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  const r = await prisma.paymentRequest.create({ data: { code, tillId, restaurantId: g.r.id, createdBy: g.r.actor, amount: text.replace(/\.$/, ''), expiresAt: new Date(Date.now() + LIFE_SECONDS * 1000) } });
  return NextResponse.json({ id: r.id, url: `${appUrl() || new URL(req.url).origin}/p/${code}`, seconds: LIFE_SECONDS });
}
