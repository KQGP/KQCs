import { csvCell } from '@/lib/csv';
import { hideBalance } from '@/lib/money';
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
import { cardLabel, parseCardNo } from '@/lib/card-no';
export const dynamic = 'force-dynamic';
const PAGE = 40;
const UNDO_MINUTES = 10;

type HistRow = {
  purchases: number;
  amount: number | string;
  undone: number;
  declined: number;
  count: number;
  rows: {
    id: string;
    at: string;
    guest: string;
    room: string;
    cardNo: number;
    amount: number | string;
    status: 'Paid' | 'Undone' | 'Declined';
    reason: string | null;
    undoneAt: string | null;
    by: string | null;
    cardActive: boolean;
  }[];
};

export async function GET(req: Request) {
  const g = await cashierGuard(); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const status = u.get('status') ?? 'ALL', q = (u.get('q') ?? '').trim(), page = Math.min(100_000, Math.max(1, Math.floor(Number(u.get('page'))) || 1));

  if (u.get('format') === 'csv') {
    const all = await prisma.transaction.findMany({
      where: {
        restaurantId: g.r.id, type: 'REDEMPTION', createdAt: { gte: start, lte: end },
        ...(q ? { wallet: { OR: [{ guestName: { contains: q, mode: 'insensitive' } }, { roomOrRef: { contains: q, mode: 'insensitive' } }, ...(parseCardNo(q) ? [{ cardNo: parseCardNo(q)! }] : [])] } } : {})
      },
      select: {
        createdAt: true, status: true, amount: true, declineReason: true, actor: true,
        wallet: { select: { guestName: true, roomOrRef: true, cardNo: true } },
        reversedBy: { select: { id: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 5000
    });
    const filtered = all.filter((x) => status === 'APPROVED' ? x.status === 'APPROVED' && !x.reversedBy : status === 'UNDONE' ? x.status === 'APPROVED' && !!x.reversedBy : status === 'DECLINED' ? x.status === 'DECLINED' : true);
    const label = (x: (typeof all)[number]) => (x.status === 'DECLINED' ? 'Declined' : x.reversedBy ? 'Undone' : 'Paid');
    const head = ['date', 'card_no', 'guest', 'id', 'status', 'amount_sar', 'note', 'by'];
    const body = filtered.map((x) => [x.createdAt.toISOString(), cardLabel(x.wallet.cardNo), x.wallet.guestName, x.wallet.roomOrRef, label(x), fmt(x.amount), hideBalance(x.declineReason ?? ''), x.actor ?? '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="sales-${from}_${to}.csv"` } });
  }

  const baseConds: Prisma.Sql[] = [
    Prisma.sql`t.restaurant_id = ${g.r.id}::uuid`,
    Prisma.sql`t.type = 'REDEMPTION'::"TxType"`,
    Prisma.sql`t.created_at >= ${start}`,
    Prisma.sql`t.created_at <= ${end}`
  ];
  const needsWalletInBase = Boolean(q);
  if (q) {
    const like = `%${q}%`;
    baseConds.push(Prisma.sql`(w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like} OR w.card_no = ${parseCardNo(q) ?? -1})`);
  }
  const baseWhere = Prisma.join(baseConds, ' AND ');
  const fromBase = needsWalletInBase
    ? Prisma.sql`transactions t JOIN guest_wallets w ON w.id = t.wallet_id`
    : Prisma.sql`transactions t`;
  const statusCond = status === 'APPROVED'
    ? Prisma.sql`t.status = 'APPROVED'::"TxStatus" AND rv.id IS NULL`
    : status === 'UNDONE'
      ? Prisma.sql`t.status = 'APPROVED'::"TxStatus" AND rv.id IS NOT NULL`
      : status === 'DECLINED'
        ? Prisma.sql`t.status = 'DECLINED'::"TxStatus"`
        : Prisma.sql`TRUE`;
  const offset = (page - 1) * PAGE;

  // Aggregate totals without joining guest_wallets unless a search query is active.
  const [res] = await prisma.$queryRaw<HistRow[]>(Prisma.sql`
    WITH totals AS (
      SELECT
        (COUNT(*) FILTER (WHERE t.status = 'APPROVED' AND rv.id IS NULL))::int AS purchases,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED' AND rv.id IS NULL), 0) AS amount,
        (COUNT(*) FILTER (WHERE t.status = 'APPROVED' AND rv.id IS NOT NULL))::int AS undone,
        (COUNT(*) FILTER (WHERE t.status = 'DECLINED'))::int AS declined,
        (COUNT(*) FILTER (WHERE ${statusCond}))::int AS count
      FROM ${fromBase}
      LEFT JOIN transactions rv ON rv.reverses_id = t.id
      WHERE ${baseWhere}
    ),
    paged AS (
      SELECT COALESCE(json_agg(x ORDER BY x.at DESC, x.id DESC), '[]'::json) AS rows
      FROM (
        SELECT
          t.id::text AS id,
          t.created_at AS at,
          w.guest_name AS guest,
          w.room_or_ref AS room,
          w.card_no AS "cardNo",
          t.amount,
          CASE WHEN t.status = 'DECLINED' THEN 'Declined' WHEN rv.id IS NOT NULL THEN 'Undone' ELSE 'Paid' END AS status,
          t.decline_reason AS reason,
          rv.created_at AS "undoneAt",
          t.actor AS by,
          (w.status = 'ACTIVE' AND w.expires_at > now()) AS "cardActive"
        FROM transactions t
        JOIN guest_wallets w ON w.id = t.wallet_id
        LEFT JOIN transactions rv ON rv.reverses_id = t.id
        WHERE ${baseWhere} AND ${statusCond}
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ${PAGE} OFFSET ${offset}
      ) x
    )
    SELECT totals.purchases, totals.amount, totals.undone, totals.declined, totals.count, paged.rows
    FROM totals, paged
  `);

  const count = Number(res?.count ?? 0);
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  const now = Date.now();
  return NextResponse.json({
    payable: fmt(g.r.payableBalance),
    totals: {
      purchases: Number(res?.purchases ?? 0),
      amount: fmt(res?.amount ?? 0),
      undone: Number(res?.undone ?? 0),
      declined: Number(res?.declined ?? 0)
    },
    count,
    page,
    pages: Math.max(1, Math.ceil(count / PAGE)),
    rows: rows.map(({ cardActive, ...x }) => ({
      ...x,
      amount: fmt(x.amount),
      reason: x.reason && hideBalance(x.reason),
      canUndo: x.status === 'Paid' && cardActive && x.by === g.r.actor && now - new Date(x.at).getTime() <= UNDO_MINUTES * 60_000
    }))
  });
}
