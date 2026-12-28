import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  if (new URL(req.url).searchParams.get('lite') === '1') {
    const list = await prisma.restaurant.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, active: true, archivedAt: true }
    });
    return NextResponse.json(list.map((r) => ({ id: r.id, name: r.name, active: r.active, archived: !!r.archivedAt })));
  }
  const rs = await prisma.restaurant.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, code: true, name: true, kind: true, archivedAt: true, active: true, payableBalance: true,
      settlements: { where: { voidedAt: null }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, number: true, createdAt: true, amount: true, note: true } }
    }
  });
  return NextResponse.json(rs.map((r) => ({
    id: r.id, code: r.code, name: r.name, kind: r.kind, archived: !!r.archivedAt, active: r.active, payable: fmt(r.payableBalance),
    settlements: r.settlements.map((s) => ({ id: s.id, number: s.number, at: s.createdAt, amount: fmt(s.amount), note: s.note }))
  })));
}
