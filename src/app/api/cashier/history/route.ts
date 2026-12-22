import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';
const PAGE = 40;
const UNDO_MINUTES = 10;
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

type HistRow = {
  meals: number;
  amount: number | string;
  undone: number;
  declined: number;
  count: number;
  rows: {
    id: string;
    at: string;
    guest: string;
    room: string;
    amount: number | string;
    status: 'Paid' | 'Undone' | 'Declined';
    reason: string | null;
    undoneAt: string | null;
  }[];
};

export async function GET(req: Request) {
  const g = await cashierGuard(); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const status = u.get('status') ?? 'ALL', q = (u.get('q') ?? '').trim(), page = Math.max(1, Number(u.get('page')) || 1);

  if (u.get('format') === 'csv') {
    const all = await prisma.transaction.findMany({
      where: {
        restaurantId: g.r.id, type: 'REDEMPTION', createdAt: { gte: start, lte: end },
        ...(q ? { wallet: { OR: [{ guestName: { contains: q, mode: 'insensitive' } }, { roomOrRef: { contains: q, mode: 'insensitive' } }] } } : {})
      },
      select: {
        createdAt: true, status: true, amount: true, declineReason: true,
        wallet: { select: { guestName: true, roomOrRef: true } },
        reversedBy: { select: { id: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 5000
    });
    const filtered = all.filter((x) => status === 'APPROVED' ? x.status === 'APPROVED' && !x.reversedBy : status === 'UNDONE' ? x.status === 'APPROVED' && !!x.reversedBy : status === 'DECLINED' ? x.status === 'DECLINED' : true);
    const label = (x: (typeof all)[number]) => (x.status === 'DECLINED' ? 'Declined' : x.reversedBy ? 'Undone' : 'Paid');
    const head = ['date', 'guest', 'room_or_ref', 'status', 'amount_sar', 'note'];
    const body = filtered.map((x) => [x.createdAt.toISOString(), x.wallet.guestName, x.wallet.roomOrRef, label(x), fmt(x.amount), x.declineReason ?? '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="meals-${from}_${to}.csv"` } });
  }

  const baseConds: Prisma.Sql[] = [
    Prisma.sql`t.restaurant_id = ${g.r.id}::uuid`,
    Prisma.sql`t.type = 'REDEMPTION'`,
    Prisma.sql`t.created_at >= ${start}`,
    Prisma.sql`t.created_at <= ${end}`
  ];
  if (q) {
    const like = `%${q}%`;
    baseConds.push(Prisma.sql`(w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like})`);
  }
  const baseWhere = Prisma.join(baseConds, ' AND ');
  const statusCond = status === 'APPROVED'
    ? Prisma.sql`status = 'Paid'`
    : status === 'UNDONE'
      ? Prisma.sql`status = 'Undone'`
      : status === 'DECLINED'
        ? Prisma.sql`status = 'Declined'`
        : Prisma.sql`TRUE`;
  const offset = (page - 1) * PAGE;

  const [res] = await prisma.$queryRaw<HistRow[]>(Prisma.sql`
    WITH base AS (
      SELECT
        t.id,
        t.created_at,
        w.guest_name,
        w.room_or_ref,
        t.amount,
        CASE WHEN t.status = 'DECLINED' THEN 'Declined' WHEN rv.id IS NOT NULL THEN 'Undone' ELSE 'Paid' END AS status,
        t.decline_reason,
        rv.created_at AS undone_at
      FROM transactions t
      JOIN guest_wallets w ON w.id = t.wallet_id
      LEFT JOIN transactions rv ON rv.reverses_id = t.id
      WHERE ${baseWhere}
    ),
    totals AS (
      SELECT
        (COUNT(*) FILTER (WHERE status = 'Paid'))::int AS meals,
        COALESCE(SUM(amount) FILTER (WHERE status = 'Paid'), 0) AS amount,
        (COUNT(*) FILTER (WHERE status = 'Undone'))::int AS undone,
        (COUNT(*) FILTER (WHERE status = 'Declined'))::int AS declined
      FROM base
    ),
    filtered AS (
      SELECT * FROM base WHERE ${statusCond}
    ),
    cnt AS (
      SELECT COUNT(*)::int AS count FROM filtered
    ),
    paged AS (
      SELECT COALESCE(json_agg(x ORDER BY x.at DESC, x.id DESC), '[]'::json) AS rows
      FROM (
        SELECT id::text AS id, created_at AS at, guest_name AS guest, room_or_ref AS room, amount, status, decline_reason AS reason, undone_at AS "undoneAt"
        FROM filtered
        ORDER BY created_at DESC, id DESC
        LIMIT ${PAGE} OFFSET ${offset}
      ) x
    )
    SELECT totals.meals, totals.amount, totals.undone, totals.declined, cnt.count, paged.rows
    FROM totals, cnt, paged
  `);

  const count = Number(res?.count ?? 0);
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  const now = Date.now();
  return NextResponse.json({
    payable: fmt(g.r.payableBalance),
    totals: {
      meals: Number(res?.meals ?? 0),
      amount: fmt(res?.amount ?? 0),
      undone: Number(res?.undone ?? 0),
      declined: Number(res?.declined ?? 0)
    },
    count,
    page,
    pages: Math.max(1, Math.ceil(count / PAGE)),
    rows: rows.map((x) => ({
      ...x,
      amount: fmt(x.amount),
      canUndo: x.status === 'Paid' && now - new Date(x.at).getTime() <= UNDO_MINUTES * 60_000
    }))
  });
}
