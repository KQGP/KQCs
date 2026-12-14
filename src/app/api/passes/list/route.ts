import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  const all = new URL(req.url).searchParams.get('status') === 'all';
  const live = { status: 'ACTIVE' as const, expiresAt: { gt: new Date() } };
  const wallets = await prisma.guestWallet.findMany({ where: all ? {} : live, include: { company: true }, orderBy: { createdAt: 'desc' }, take: 500 });
  const totals = await prisma.guestWallet.groupBy({ by: ['companyId'], where: live, _sum: { currentBalance: true }, _count: true });
  const companies = await prisma.company.findMany();
  return NextResponse.json({
    wallets: wallets.map((w) => ({
      id: w.id, guestName: w.guestName, roomOrRef: w.roomOrRef, company: w.company.name, balance: fmt(w.currentBalance), initial: fmt(w.initialBalance),
      status: w.status === 'ACTIVE' && w.expiresAt.getTime() <= Date.now() ? 'EXPIRED' : w.status, stopReason: w.stopReason, phone: w.phone, email: w.email, expiresAt: w.expiresAt
    })),
    totals: totals.map((t) => ({ company: companies.find((c) => c.id === t.companyId)?.name ?? '', passes: t._count, balance: fmt(t._sum.currentBalance ?? 0) }))
  });
}
