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
    company: string;
    restaurant: string;
    actor: string;
    note: string;
    reversed: boolean;
  }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
  const type = u.get('type') ?? 'ALL', status = u.get('status') ?? 'ALL', restaurantId = u.get('restaurantId') ?? '', companyId = u.get('companyId') ?? '', q = (u.get('q') ?? '').trim();
  const page = Math.max(1, Number(u.get('page')) || 1);

  if (u.get('format') === 'csv') {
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
    const raw = await prisma.transaction.findMany({
      where,
      select: {
        createdAt: true, type: true, status: true, amount: true, actor: true, declineReason: true,
        wallet: { select: { guestName: true, roomOrRef: true, company: { select: { name: true } } } },
        restaurant: { select: { name: true } },
        reversedBy: { select: { id: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 10000
    });
    const head = ['date', 'type', 'status', 'amount_sar', 'guest', 'room_or_ref', 'company', 'restaurant', 'by', 'note', 'cancelled'];
    const body = raw.map((x) => [x.createdAt, x.type, x.status, fmt(x.amount), x.wallet.guestName, x.wallet.roomOrRef, x.wallet.company.name, x.restaurant?.name ?? '', x.actor ?? '', x.declineReason ?? '', x.reversedBy ? 'yes' : '']);
    return new NextResponse('\uFEFF' + [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ledger-${from}_${to}.csv"` } });
  }

  const conds: Prisma.Sql[] = [Prisma.sql`t.created_at >= ${start}`, Prisma.sql`t.created_at <= ${end}`];
  const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  if (TYPES.includes(type)) conds.push(Prisma.sql`t.type::text = ${type}`);
  if (status === 'APPROVED' || status === 'DECLINED') conds.push(Prisma.sql`t.status::text = ${status}`);
  if (restaurantId && isUuid(restaurantId)) conds.push(Prisma.sql`t.restaurant_id = ${restaurantId}::uuid`);
  if (companyId && isUuid(companyId)) conds.push(Prisma.sql`w.company_id = ${companyId}::uuid`);
  if (q) {
    const like = `%${q}%`;
    conds.push(Prisma.sql`(w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like})`);
  }
  const whereSql = Prisma.join(conds, ' AND ');
  const offset = (page - 1) * PAGE;

  const [res] = await prisma.$queryRaw<LedgerQueryRow[]>(Prisma.sql`
    WITH filtered AS (
      SELECT
        t.id,
        t.created_at,
        t.type,
        t.status,
        t.amount,
        t.actor,
        t.decline_reason,
        t.restaurant_id,
        w.guest_name,
        w.room_or_ref,
        w.company_id
      FROM transactions t
      JOIN guest_wallets w ON w.id = t.wallet_id
      WHERE ${whereSql}
    ),
    totals AS (
      SELECT
        COUNT(*)::int AS count,
        COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND type = 'ISSUANCE'), 0) AS issued,
        COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND type = 'REDEMPTION'), 0) AS gross,
        COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND type = 'REVERSAL'), 0) AS reversed,
        COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND type = 'EXPIRY_VOID'), 0) AS voided
      FROM filtered
    ),
    paged AS (
      SELECT COALESCE(json_agg(x ORDER BY x.at DESC, x.id DESC), '[]'::json) AS rows
      FROM (
        SELECT
          f.id::text AS id,
          f.created_at AS at,
          f.type::text AS type,
          f.status::text AS status,
          f.amount,
          f.guest_name AS guest,
          f.room_or_ref AS room,
          c.name AS company,
          COALESCE(r.name, '') AS restaurant,
          COALESCE(f.actor, '') AS actor,
          COALESCE(f.decline_reason, '') AS note,
          (rv.id IS NOT NULL) AS reversed
        FROM filtered f
        JOIN companies c ON c.id = f.company_id
        LEFT JOIN restaurants r ON r.id = f.restaurant_id
        LEFT JOIN transactions rv ON rv.reverses_id = f.id
        ORDER BY f.created_at DESC, f.id DESC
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
    }
  });
}
