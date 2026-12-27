import { NextResponse } from 'next/server';
import { clientIp } from '@/lib/auth';
import { checkMerchant } from '@/lib/merchant-login';
import { signTerminal } from '@/lib/tokens';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { restaurantId, username, pin } = await req.json().catch(() => ({}));
  const m = await checkMerchant(restaurantId, pin, clientIp(req), username);
  if (m.res) return m.res;
  return NextResponse.json({ token: await signTerminal(m.r.id, m.r.sessionVersion, m.user), merchant: m.r.name });
}
