import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';
const PAGE = 40;
const UNDO_MINUTES = 10;
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function GET(req: Request) {
  const g = await cashierGuard(); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const status = u.get('status') ?? 'ALL', q = (u.get('q') ?? '').trim(), page = Math.max(1, Number(u.get('page')) || 1);

  const all = await prisma.transaction.findMany({
    where: { restaurantId: g.r.id, type: 'REDEMPTION', createdAt: { gte: start, lte: end }, ...(q ? { wallet: { OR: [{ guestName: { contains: q, mode: 'insensitive' } }, { roomOrRef: { contains: q, mode: 'insensitive' } }] } } : {}) },
    include: { wallet: true, reversedBy: true }, orderBy: { createdAt: 'desc' }, take: 5000
  });
  const kept = all.filter((x) => (x.status === 'APPROVED' && !x.reversedBy));
  const totals = {
    meals: kept.length, amount: fmt(kept.reduce((s, x) => s.plus(x.amount), D(0))),
    undone: all.filter((x) => x.status === 'APPROVED' && x.reversedBy).length, declined: all.filter((x) => x.status === 'DECLINED').length
  };
  const filtered = all.filter((x) => status === 'APPROVED' ? x.status === 'APPROVED' && !x.reversedBy : status === 'UNDONE' ? x.status === 'APPROVED' && !!x.reversedBy : status === 'DECLINED' ? x.status === 'DECLINED' : true);
  const label = (x: (typeof all)[number]) => (x.status === 'DECLINED' ? 'Declined' : x.reversedBy ? 'Undone' : 'Paid');

  if (u.get('format') === 'csv') {
    const head = ['date', 'guest', 'room_or_ref', 'status', 'amount_sar', 'note'];
    const body = filtered.map((x) => [x.createdAt.toISOString(), x.wallet.guestName, x.wallet.roomOrRef, label(x), fmt(x.amount), x.declineReason ?? '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="meals-${from}_${to}.csv"` } });
  }
  const slice = filtered.slice((page - 1) * PAGE, page * PAGE);
  return NextResponse.json({
    payable: fmt(g.r.payableBalance), totals, count: filtered.length, page, pages: Math.max(1, Math.ceil(filtered.length / PAGE)),
    rows: slice.map((x) => ({
      id: x.id, at: x.createdAt, guest: x.wallet.guestName, room: x.wallet.roomOrRef, amount: fmt(x.amount), status: label(x), reason: x.declineReason,
      undoneAt: x.reversedBy?.createdAt ?? null, canUndo: x.status === 'APPROVED' && !x.reversedBy && Date.now() - x.createdAt.getTime() <= UNDO_MINUTES * 60_000
    }))
  });
}
