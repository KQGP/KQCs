import { NextResponse } from 'next/server';
import { Prisma, type TxStatus, type TxType } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';
const PAGE = 50;
const TYPES = ['ISSUANCE', 'REDEMPTION', 'REVERSAL', 'EXPIRY_VOID'];
const csvCell = (v: unknown) => { const s = v instanceof Date ? v.toISOString() : String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const type = u.get('type') ?? 'ALL', status = u.get('status') ?? 'ALL', restaurantId = u.get('restaurantId') ?? '', companyId = u.get('companyId') ?? '', q = (u.get('q') ?? '').trim();
  const page = Math.max(1, Number(u.get('page')) || 1);

  const walletFilter: Prisma.GuestWalletWhereInput = {
    ...(companyId ? { companyId } : {}),
    ...(q ? { OR: [{ guestName: { contains: q, mode: 'insensitive' } }, { roomOrRef: { contains: q, mode: 'insensitive' } }] } : {})
  };
  const where: Prisma.TransactionWhereInput = {
    createdAt: { gte: start, lte: end },
    ...(TYPES.includes(type) ? { type: type as TxType } : {}),
    ...(status === 'APPROVED' || status === 'DECLINED' ? { status: status as TxStatus } : {}),
    ...(restaurantId ? { restaurantId } : {}),
    ...(Object.keys(walletFilter).length ? { wallet: walletFilter } : {})
  };
  const include = { wallet: { include: { company: true } }, restaurant: true, reversedBy: { select: { id: true } } } as const;
  const asRow = (x: any) => ({
    id: x.id, at: x.createdAt, type: x.type, status: x.status, amount: fmt(x.amount), guest: x.wallet.guestName, room: x.wallet.roomOrRef, company: x.wallet.company.name,
    restaurant: x.restaurant?.name ?? '', actor: x.actor ?? '', note: x.declineReason ?? '', reversed: !!x.reversedBy
  });

  if (u.get('format') === 'csv') {
    const rows = (await prisma.transaction.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 10000 })).map(asRow);
    const head = ['date', 'type', 'status', 'amount_sar', 'guest', 'room_or_ref', 'company', 'restaurant', 'by', 'note', 'cancelled'];
    const body = rows.map((r) => [r.at, r.type, r.status, r.amount, r.guest, r.room, r.company, r.restaurant, r.actor, r.note, r.reversed ? 'yes' : '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ledger-${from}_${to}.csv"` } });
  }

  const [rows, count, sums] = await Promise.all([
    prisma.transaction.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE }),
    prisma.transaction.count({ where }),
    prisma.transaction.groupBy({ by: ['type'], where: { ...where, status: 'APPROVED' }, _sum: { amount: true } })
  ]);
  const sum = (t: string) => Number(sums.find((s) => s.type === t)?._sum.amount ?? 0);
  return NextResponse.json({
    rows: rows.map(asRow), count, page, pages: Math.max(1, Math.ceil(count / PAGE)),
    totals: { issued: sum('ISSUANCE'), consumed: sum('REDEMPTION') - sum('REVERSAL'), reversed: sum('REVERSAL'), voided: sum('EXPIRY_VOID') }
  });
}
