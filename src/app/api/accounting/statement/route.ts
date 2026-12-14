import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
import { restaurantOwedAt, statementLines, sumLines } from '@/lib/statements';
import { orgIssuer } from '@/lib/brand';
export const dynamic = 'force-dynamic';
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const u = new URL(req.url).searchParams;
    const kind = u.get('kind') === 'restaurant' ? 'restaurant' : 'company';
    const id = u.get('id') ?? '';
    const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
    const issuer = orgIssuer();
    let entity: { name: string; sub: string };
    let extras: Record<string, unknown> = {};

    if (kind === 'company') {
      const c = await prisma.company.findUnique({ where: { id } });
      if (!c) throw new Error('Company not found');
      entity = { name: c.name, sub: c.contactEmail };
      const [iss, voi, live, passes] = await Promise.all([
        prisma.transaction.aggregate({ where: { type: 'ISSUANCE', status: 'APPROVED', createdAt: { gte: start, lte: end }, wallet: { companyId: id } }, _sum: { amount: true } }),
        prisma.transaction.aggregate({ where: { type: 'EXPIRY_VOID', status: 'APPROVED', createdAt: { gte: start, lte: end }, wallet: { companyId: id } }, _sum: { amount: true } }),
        prisma.guestWallet.aggregate({ where: { companyId: id, status: 'ACTIVE', expiresAt: { gt: new Date() } }, _sum: { currentBalance: true } }),
        prisma.guestWallet.count({ where: { companyId: id, createdAt: { gte: start, lte: end } } })
      ]);
      extras = { creditIssued: fmt(iss._sum.amount ?? 0), expiredOrVoided: fmt(voi._sum.amount ?? 0), unspentNow: fmt(live._sum.currentBalance ?? 0), passesIssued: passes };
    } else {
      const r = await prisma.restaurant.findUnique({ where: { id } });
      if (!r) throw new Error('Restaurant not found');
      entity = { name: r.name, sub: r.code ? `ID ${r.code}` : '' };
      const [opening, closing, payouts] = await Promise.all([
        restaurantOwedAt(id, new Date(start.getTime() - 1)), restaurantOwedAt(id, end),
        prisma.settlement.findMany({ where: { restaurantId: id, createdAt: { gte: start, lte: end } }, orderBy: { createdAt: 'asc' } })
      ]);
      extras = { opening: fmt(opening), closing: fmt(closing), payouts: payouts.map((p) => ({ id: p.id, number: p.number, at: p.createdAt, amount: fmt(p.amount), note: p.note })), paidInPeriod: fmt(payouts.reduce((s, p) => s.plus(p.amount), D(0))) };
    }

    const lines = await statementLines(kind, id, start, end);
    const total = fmt(sumLines(lines));
    if (u.get('format') === 'csv') {
      const head = ['date', 'type', 'guest', 'room_or_ref', 'restaurant', 'amount_sar'];
      const body = lines.map((l) => [l.at.toISOString(), l.kind, l.guest, l.room, l.restaurant, l.amount]);
      return new NextResponse('\uFEFF' + [head, ...body, ['', '', '', '', 'TOTAL', total]].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="statement-${entity.name.replace(/[^\w-]+/g, '_')}-${from}_${to}.csv"` } });
    }
    return NextResponse.json({ kind, entity, from, to, issuer, lines: lines.map((l) => ({ ...l, at: l.at.toISOString() })), total, meals: lines.filter((l) => l.kind === 'Purchase').length, extras });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });
  }
}
