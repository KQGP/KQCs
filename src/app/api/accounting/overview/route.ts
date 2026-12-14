import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
export const dynamic = 'force-dynamic';
const n = (v: unknown) => Number(v ?? 0);

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url);
  const { from, to, start, end } = parseRange(u.searchParams.get('from'), u.searchParams.get('to'));
  const days = Math.round((end.getTime() - start.getTime()) / 86400_000);
  const byMonth = days > 62;

  const [[agg], passes, liability, payable, paidOut, receivable, invoiced, series, topRestaurants, topCompanies] = await Promise.all([
    prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'ISSUANCE'), 0) AS issued, COALESCE(SUM(amount) FILTER (WHERE type = 'REDEMPTION'), 0) AS gross,
             COALESCE(SUM(amount) FILTER (WHERE type = 'REVERSAL'), 0) AS reversed, COALESCE(SUM(amount) FILTER (WHERE type = 'EXPIRY_VOID'), 0) AS voided,
             (COUNT(*) FILTER (WHERE type = 'REDEMPTION'))::int AS meals, (COUNT(*) FILTER (WHERE type = 'REVERSAL'))::int AS reversals
      FROM transactions WHERE status = 'APPROVED' AND created_at BETWEEN ${start} AND ${end}`),
    prisma.guestWallet.count({ where: { createdAt: { gte: start, lte: end } } }),
    prisma.guestWallet.aggregate({ where: { status: 'ACTIVE', expiresAt: { gt: new Date() } }, _sum: { currentBalance: true } }),
    prisma.restaurant.aggregate({ _sum: { payableBalance: true } }),
    prisma.settlement.aggregate({ where: { createdAt: { gte: start, lte: end } }, _sum: { amount: true } }),
    prisma.invoice.aggregate({ where: { status: 'ISSUED' }, _sum: { total: true }, _count: true }),
    prisma.invoice.aggregate({ where: { status: { not: 'VOID' }, createdAt: { gte: start, lte: end } }, _sum: { total: true } }),
    prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT to_char(timezone('Asia/Riyadh', created_at), ${byMonth ? 'YYYY-MM' : 'YYYY-MM-DD'}) AS k,
             SUM(CASE WHEN type = 'REVERSAL' THEN -amount ELSE amount END) AS net, (COUNT(*) FILTER (WHERE type = 'REDEMPTION'))::int AS meals
      FROM transactions WHERE status = 'APPROVED' AND type IN ('REDEMPTION', 'REVERSAL') AND created_at BETWEEN ${start} AND ${end} GROUP BY 1 ORDER BY 1`),
    prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT r.name, SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END) AS net, (COUNT(*) FILTER (WHERE t.type = 'REDEMPTION'))::int AS meals
      FROM transactions t JOIN restaurants r ON r.id = t.restaurant_id
      WHERE t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL') AND t.created_at BETWEEN ${start} AND ${end} GROUP BY r.name ORDER BY net DESC LIMIT 5`),
    prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT c.name, SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END) AS net, (COUNT(*) FILTER (WHERE t.type = 'REDEMPTION'))::int AS meals
      FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id JOIN companies c ON c.id = w.company_id
      WHERE t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL') AND t.created_at BETWEEN ${start} AND ${end} GROUP BY c.name ORDER BY net DESC LIMIT 5`)
  ]);

  // fill empty days so the chart shows gaps honestly
  const map = new Map(series.map((s) => [s.k as string, s]));
  const points: { label: string; value: number; meals: number }[] = [];
  if (byMonth) series.forEach((s) => points.push({ label: s.k, value: n(s.net), meals: s.meals }));
  else for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d = new Date(d.getTime() + 86400_000)) {
    const k = d.toISOString().slice(0, 10); const s = map.get(k);
    points.push({ label: k, value: n(s?.net), meals: s?.meals ?? 0 });
  }
  const net = n(agg.gross) - n(agg.reversed);
  return NextResponse.json({
    from, to, passesIssued: passes, issued: n(agg.issued), consumed: net, meals: agg.meals - agg.reversals, reversed: n(agg.reversed), voided: n(agg.voided),
    unspentCredit: n(liability._sum.currentBalance), owedToRestaurants: n(payable._sum.payableBalance), paidOut: n(paidOut._sum.amount),
    receivables: n(receivable._sum.total), receivablesCount: receivable._count, invoiced: n(invoiced._sum.total),
    points, byMonth,
    topRestaurants: topRestaurants.map((r) => ({ name: r.name, net: n(r.net), meals: r.meals })),
    topCompanies: topCompanies.map((r) => ({ name: r.name, net: n(r.net), meals: r.meals }))
  });
}
