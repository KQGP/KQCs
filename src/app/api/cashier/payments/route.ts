import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

export async function GET() {
  const g = await cashierGuard(); if (g.res) return g.res;
  const [rows, agg] = await Promise.all([
    prisma.settlement.findMany({ where: { restaurantId: g.r.id }, orderBy: { number: 'desc' }, take: 200 }),
    prisma.settlement.aggregate({ where: { restaurantId: g.r.id }, _sum: { amount: true } })
  ]);
  return NextResponse.json({
    restaurant: g.r.name, owed: fmt(g.r.payableBalance), paidTotal: fmt(agg._sum.amount ?? 0),
    rows: rows.map((s) => ({ id: s.id, number: s.number, at: s.createdAt, amount: fmt(s.amount), note: s.note }))
  });
}
