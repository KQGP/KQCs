import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end } = parseRange(u.get('from') ?? '1970-01-01', u.get('to') ?? '2999-12-31');
  const restaurantId = u.get('restaurantId');
  const where = { createdAt: { gte: start, lte: end }, ...(restaurantId ? { restaurantId } : {}) };
  const [rows, agg] = await Promise.all([
    prisma.settlement.findMany({ where, include: { restaurant: true }, orderBy: { number: 'desc' }, take: 300 }),
    prisma.settlement.aggregate({ where, _sum: { amount: true } })
  ]);
  return NextResponse.json({ total: fmt(agg._sum.amount ?? 0), rows: rows.map((s) => ({ id: s.id, number: s.number, at: s.createdAt, restaurant: s.restaurant.name, amount: fmt(s.amount), note: s.note, by: s.createdBy })) });
}
