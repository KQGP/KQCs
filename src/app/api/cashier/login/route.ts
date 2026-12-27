import { NextResponse } from 'next/server';
import { checkMerchant } from '@/lib/merchant-login';
import { signCashierSession } from '@/lib/tokens';
import { clientIp } from '@/lib/auth';

export async function POST(req: Request) {
  const { restaurantId, username, pin, remember } = await req.json().catch(() => ({}));
  const m = await checkMerchant(restaurantId, pin, clientIp(req), username);
  if (m.res) return m.res;
  const r = m.r;
  const res = NextResponse.json({ name: r.name, user: m.user?.name ?? null });
  res.cookies.set('cashier', await signCashierSession(r.id, r.sessionVersion, !!remember, m.user), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: remember ? 30 * 86400 : 43200 });
  return res;
}
