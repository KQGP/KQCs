import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

export async function GET() {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const rs = await prisma.restaurant.findMany({ orderBy: { createdAt: 'asc' }, include: { settlements: { orderBy: { createdAt: 'desc' }, take: 3 } } });
  return NextResponse.json(rs.map((r) => ({
    id: r.id, code: r.code, name: r.name, kind: r.kind, archived: !!r.archivedAt, active: r.active, payable: fmt(r.payableBalance),
    settlements: r.settlements.map((s) => ({ id: s.id, number: s.number, at: s.createdAt, amount: fmt(s.amount), note: s.note }))
  })));
}
