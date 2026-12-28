import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { accounts } from '@/lib/accounts';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

export async function GET() {
  const g = await cashierGuard(); if (g.res) return g.res;
  // Money matters are for the main account only (signed in without a username).
  if (g.r.userName !== null) return NextResponse.json({ error: 'Only the main account can see payments' }, { status: 403 });
  const where = { restaurantId: g.r.id, voidedAt: null };
  const [[account], sum, rows] = await Promise.all([
    accounts('partner', g.r.id),
    prisma.payment.aggregate({ where, _sum: { amount: true } }),
    prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, createdAt: true, amount: true, periodTo: true, reference: true } })
  ]);
  return NextResponse.json({
    owed: account?.balance ?? '0.00',
    paidTotal: fmt(sum._sum.amount ?? 0),
    rows: rows.map((p) => ({ id: p.id, at: p.createdAt, amount: fmt(p.amount), periodTo: p.periodTo.toISOString().slice(0, 10), reference: p.reference }))
  });
}
