import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { signCashierSession } from '@/lib/tokens';
import { clientIp } from '@/lib/auth';
import { clearFailures, isBlocked, recordFailure } from '@/lib/throttle';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const { restaurantId, pin, remember } = await req.json().catch(() => ({}));
  const id = String(restaurantId ?? '').trim();
  const keys = [`cashier:id:${id.toLowerCase()}`, `cashier:ip:${clientIp(req)}`];
  if (await isBlocked(keys)) return NextResponse.json({ error: 'Too many attempts. Try again in 5 minutes.' }, { status: 429 });

  const r = UUID.test(id)
    ? await prisma.restaurant.findUnique({ where: { id } })
    : /^[A-Za-z0-9_-]{1,20}$/.test(id) ? await prisma.restaurant.findUnique({ where: { code: id } }) : null;
  const ok = await bcrypt.compare(String(pin ?? ''), r?.pinCode ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi');
  if (!r || !ok) { await recordFailure(keys); return NextResponse.json({ error: 'Wrong restaurant ID or password' }, { status: 401 }); }
  if (!r.active) return NextResponse.json({ error: 'This merchant account is disabled. Contact the account owner.' }, { status: 403 });
  await clearFailures(keys);
  const res = NextResponse.json({ name: r.name });
  res.cookies.set('cashier', await signCashierSession(r.id, r.sessionVersion, !!remember), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: remember ? 30 * 86400 : 43200 });
  return res;
}
