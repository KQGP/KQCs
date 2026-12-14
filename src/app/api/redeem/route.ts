import { NextResponse } from 'next/server';
import { cashierGuard } from '@/lib/auth';
import { redeem } from '@/lib/ledger';

export async function POST(req: Request) {
  const g = await cashierGuard(); if (g.res) return g.res;
  const b = await req.json().catch(() => ({}));
  const key = b.idempotencyKey ?? req.headers.get('idempotency-key');
  if (!b.token || !b.amount || !key) return NextResponse.json({ error: 'token, amount and idempotencyKey required' }, { status: 400 });
  const res = await redeem({ token: String(b.token), amount: String(b.amount), idempotencyKey: `${g.r.id}:${key}`, restaurantId: g.r.id });
  const { walletId: _internal, ...publicResult } = res; // eslint-disable-line @typescript-eslint/no-unused-vars
  return NextResponse.json(publicResult);
}
