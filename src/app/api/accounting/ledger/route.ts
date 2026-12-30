import { csvCell } from '@/lib/csv';
import { NextResponse } from 'next/server';
import { Prisma, type TxStatus, type TxType } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
import { cardLabel, parseCardNo } from '@/lib/card-no';
export const dynamic = 'force-dynamic';
const PAGE = 50;
const TYPES = ['ISSUANCE', 'REDEMPTION', 'REVERSAL', 'EXPIRY_VOID'];
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

type LedgerQueryRow = {
  count: number;
  issued: number | string;
  consumed: number | string;
  reversed: number | string;
  voided: number | string;
  rows: {
    id: string;
    at: string;
    type: string;
    status: string;
    amount: number | string;
    guest: string;
    room: string;
    cardNo: number;
    company: string;
    restaurant: string;
    actor: string;
    note: string;
    reversed: boolean;
  }[];
  restaurants?: { id: string; name: string }[];
  companies?: { id: string; name: string }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const type = u.get('type') ?? 'ALL', status = u.get('status') ?? 'ALL', restaurantId = u.get('restaurantId') ?? '', companyId = u.get('companyId') ?? '', q = (u.get('q') ?? '').trim();
  const page = Math.min(100_000, Math.max(1, Math.floor(Number(u.get('page'))) || 1));
  const wantFilters = u.get('filters') === '1';

  if (u.get('format') === 'csv') {
    const walletFilter: Prisma.GuestWalletWhereInput = {
      ...(companyId && isUuid(companyId) ? { companyId } : {}),
      ...(q ? { OR: [{ guestName: { contains: q, mode: 'insensitive' } }, { roomOrRef: { contains: q, mode: 'insensitive' } }, ...(parseCardNo(q) ? [{ cardNo: parseCardNo(q)! }] : [])] } : {})
    };
    const where: Prisma.TransactionWhereInput = {
      createdAt: { gte: start, lte: end },
      ...(TYPES.includes(type) ? { type: type as TxType } : {}),
      ...(status === 'APPROVED' || status === 'DECLINED' ? { status: status as TxStatus } : {}),
      ...(restaurantId && isUuid(restaurantId) ? { restaurantId } : {}),
      ...(Object.keys(walletFilter).length ? { wallet: walletFilter } : {})
    };
    const raw = await prisma.transaction.findMany({
      where,
      select: {
        createdAt: true, type: true, status: true, amount: true, actor: true, declineReason: true,
        wallet: { select: { guestName: true, roomOrRef: true, cardNo: true, company: { select: { name: true } } } },
        restaurant: { select: { name: true } },
        reversedBy: { select: { id: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 10000
    });
    const head = ['date', 'type', 'status', 'amount_sar', 'card_no', 'guest', 'id', 'company', 'partner', 'by', 'note', 'cancelled'];
    const body = raw.map((x) => [x.createdAt.toISOString(), x.type, x.status, fmt(x.amount), cardLabel(x.wallet.cardNo), x.wallet.guestName, x.wallet.roomOrRef, x.wallet.company.name, x.restaurant?.name ?? '', x.actor ?? '', x.declineReason ?? '', x.reversedBy ? 'yes' : '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ledger-${from}_${to}.csv"` } });
  }

  const conds: Prisma.Sql[] = [Prisma.sql`t.created_at >= ${start}`, Prisma.sql`t.created_at <= ${end}`];
  if (TYPES.includes(type)) conds.push(Prisma.sql`t.type = ${type}::"TxType"`);
  if (status === 'APPROVED' || status === 'DECLINED') conds.push(Prisma.sql`t.status = ${status}::"TxStatus"`);
  if (restaurantId && isUuid(restaurantId)) conds.push(Prisma.sql`t.restaurant_id = ${restaurantId}::uuid`);

  const needsWalletJoin = Boolean((companyId && isUuid(companyId)) || q);
  if (companyId && isUuid(companyId)) conds.push(Prisma.sql`w.company_id = ${companyId}::uuid`);
  if (q) {
    const like = `%${q}%`;
    conds.push(Prisma.sql`(w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like} OR w.card_no = ${parseCardNo(q) ?? -1})`);
  }
  const whereSql = Prisma.join(conds, ' AND ');
  const offset = (page - 1) * PAGE;

  // Skip joining guest_wallets during the aggregate scan when no company/search filter is active.
  const fromTotals = needsWalletJoin
    ? Prisma.sql`transactions t JOIN guest_wallets w ON w.id = t.wallet_id`
    : Prisma.sql`transactions t`;

  const filtersSql = wantFilters
    ? Prisma.sql`,
      (SELECT COALESCE(json_agg(r ORDER BY r.name ASC), '[]'::json) FROM (SELECT id::text AS id, name FROM restaurants) r) AS restaurants,
      (SELECT COALESCE(json_agg(c ORDER BY c.name ASC), '[]'::json) FROM (SELECT id::text AS id, name FROM companies) c) AS companies`
    : Prisma.empty;

  const [res] = await prisma.$queryRaw<LedgerQueryRow[]>(Prisma.sql`
    WITH totals AS (
      SELECT
        COUNT(*)::int AS count,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED' AND t.type = 'ISSUANCE'), 0) AS issued,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED' AND t.type = 'REDEMPTION'), 0) AS gross,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED' AND t.type = 'REVERSAL'), 0) AS reversed,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'APPROVED' AND t.type = 'EXPIRY_VOID'), 0) AS voided
      FROM ${fromTotals}
      WHERE ${whereSql}
    ),
    paged AS (
      SELECT COALESCE(json_agg(x ORDER BY x.at DESC, x.id DESC), '[]'::json) AS rows
      FROM (
        SELECT
          t.id::text AS id,
          t.created_at AS at,
          t.type::text AS type,
          t.status::text AS status,
          t.amount,
          w.guest_name AS guest,
          w.room_or_ref AS room,
          w.card_no AS "cardNo",
          c.name AS company,
          COALESCE(r.name, '') AS restaurant,
          COALESCE(t.actor, '') AS actor,
          COALESCE(t.decline_reason, '') AS note,
          (rv.id IS NOT NULL) AS reversed
        FROM transactions t
        JOIN guest_wallets w ON w.id = t.wallet_id
        JOIN companies c ON c.id = w.company_id
        LEFT JOIN restaurants r ON r.id = t.restaurant_id
        LEFT JOIN transactions rv ON rv.reverses_id = t.id
        WHERE ${whereSql}
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ${PAGE} OFFSET ${offset}
      ) x
    )
    SELECT
      totals.count,
      totals.issued,
      (totals.gross - totals.reversed) AS consumed,
      totals.reversed,
      totals.voided,
      paged.rows
      ${filtersSql}
    FROM totals, paged
  `);

  const count = Number(res?.count ?? 0);
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  return NextResponse.json({
    rows: rows.map((r) => ({ ...r, amount: fmt(r.amount) })),
    count,
    page,
    pages: Math.max(1, Math.ceil(count / PAGE)),
    totals: {
      issued: Number(res?.issued ?? 0),
      consumed: Number(res?.consumed ?? 0),
      reversed: Number(res?.reversed ?? 0),
      voided: Number(res?.voided ?? 0)
    },
    ...(wantFilters ? { restaurants: res?.restaurants ?? [], companies: res?.companies ?? [] } : {})
  });
}
