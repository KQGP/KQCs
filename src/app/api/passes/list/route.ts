import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { csvResponse } from '@/lib/csv';
import { cardLabel, parseCardNo } from '@/lib/card-no';
export const dynamic = 'force-dynamic';
const PAGE = 50;

type ListRow = {
  count: number;
  wallets: {
    id: string;
    cardNo: number;
    createdAt: string;
    guestName: string;
    roomOrRef: string;
    company: string;
    balance: number | string;
    initial: number | string;
    status: string;
    stopReason: string | null;
    phone: string | null;
    email: string | null;
    expiresAt: string;
    phones: number;
  }[];
  totals: { company: string; passes: number; balance: number | string }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  const sp = new URL(req.url).searchParams;
  const statusParam = (sp.get('status') ?? 'active').toLowerCase();
  const q = (sp.get('q') ?? '').trim();
  const page = Math.min(100_000, Math.max(1, Math.floor(Number(sp.get('page'))) || 1));
  const offset = (page - 1) * PAGE;

  const conds: Prisma.Sql[] = [];
  if (statusParam === 'active') conds.push(Prisma.sql`w.status = 'ACTIVE' AND w.expires_at > NOW()`);
  else if (statusParam === 'paused') conds.push(Prisma.sql`w.status = 'SUSPENDED' AND COALESCE(w.stop_reason, '') <> 'CANCELLED' AND w.expires_at > NOW()`);
  else if (statusParam === 'expired') conds.push(Prisma.sql`(w.status = 'EXPIRED' OR (w.expires_at <= NOW() AND COALESCE(w.stop_reason, '') <> 'CANCELLED'))`);
  else if (statusParam === 'cancelled') conds.push(Prisma.sql`w.status = 'SUSPENDED' AND w.stop_reason = 'CANCELLED'`);
  else conds.push(Prisma.sql`TRUE`);

  const companyId = sp.get('company') ?? '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) conds.push(Prisma.sql`w.company_id = ${companyId}::uuid`);
  // Date filter on the day issued or the day of expiry (Riyadh days). Either end may be left open.
  const from = sp.get('from'), to = sp.get('to');
  const column = sp.get('dateField') === 'expires' ? Prisma.sql`w.expires_at` : Prisma.sql`w.created_at`;
  if (from) conds.push(Prisma.sql`${column} >= ${parseRange(from, from).start}`);
  if (to) conds.push(Prisma.sql`${column} <= ${parseRange(to, to).end}`);
  const csv = sp.get('format') === 'csv';
  const sorts: Record<string, [string, string]> = {
    newest: ['w.created_at DESC, w.id DESC', 'x.created_at DESC, x.id DESC'],
    oldest: ['w.created_at, w.id', 'x.created_at, x.id'],
    number: ['w.card_no', 'x."cardNo"'],
    expiring: ['w.expires_at, w.id', 'x."expiresAt", x.id'],
    balance: ['w.current_balance DESC, w.id', 'x.balance DESC, x.id']
  };
  const [inner, outer] = sorts[sp.get('sort') ?? ''] ?? sorts.newest; // fixed strings only, never user text

  if (q) {
    const like = `%${q}%`;
    const no = parseCardNo(q);
    conds.push(Prisma.sql`(w.card_no = ${no ?? -1} OR w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like} OR c.name ILIKE ${like} OR COALESCE(w.phone, '') ILIKE ${like} OR COALESCE(w.email, '') ILIKE ${like})`);
  }
  const whereSql = Prisma.join(conds, ' AND ');

  const [row] = await prisma.$queryRaw<ListRow[]>(Prisma.sql`
    SELECT
      (
        SELECT COUNT(*)::int
        FROM guest_wallets w
        JOIN companies c ON c.id = w.company_id
        WHERE ${whereSql}
      ) AS count,
      (
        SELECT COALESCE(json_agg(x ORDER BY ${Prisma.raw(outer)}), '[]'::json)
        FROM (
          SELECT
            w.id::text AS id,
            w.card_no AS "cardNo",
            w.guest_name AS "guestName",
            w.room_or_ref AS "roomOrRef",
            c.name AS company,
            w.current_balance AS balance,
            w.initial_balance AS initial,
            CASE WHEN w.status = 'ACTIVE' AND w.expires_at <= NOW() THEN 'EXPIRED' ELSE w.status::text END AS status,
            w.stop_reason AS "stopReason",
            w.phone,
            w.email,
            w.expires_at AS "expiresAt",
            (SELECT COUNT(*)::int FROM device_cards d WHERE d.wallet_id = w.id AND d.qr_version = w.qr_version) AS phones,
            w.created_at,
            w.created_at AS "createdAt"
          FROM guest_wallets w
          JOIN companies c ON c.id = w.company_id
          WHERE ${whereSql}
          ORDER BY ${Prisma.raw(inner)}
          LIMIT ${csv ? 10000 : PAGE} OFFSET ${csv ? 0 : offset}
        ) x
      ) AS wallets,
      (
        SELECT COALESCE(json_agg(t), '[]'::json)
        FROM (
          SELECT
            c.name AS company,
            (COUNT(*) FILTER (WHERE w.status = 'ACTIVE'))::int AS passes,
            COALESCE(SUM(w.current_balance), 0) AS balance
          FROM guest_wallets w
          JOIN companies c ON c.id = w.company_id
          WHERE w.expires_at > NOW()
            AND w.status IN ('ACTIVE', 'SUSPENDED')
            AND COALESCE(w.stop_reason, '') <> 'CANCELLED'
          GROUP BY c.id, c.name
        ) t
      ) AS totals
  `);

  const count = Number(row?.count ?? 0);
  const wallets = Array.isArray(row?.wallets) ? row.wallets : [];
  const totals = Array.isArray(row?.totals) ? row.totals : [];
  if (csv) return csvResponse([
    ['card_no', 'guest', 'id', 'company', 'balance_sar', 'initial_sar', 'status', 'issued', 'expires', 'phone', 'email'],
    ...wallets.map((w) => [cardLabel(w.cardNo), w.guestName, w.roomOrRef, w.company, fmt(w.balance), fmt(w.initial), w.stopReason === 'CANCELLED' ? 'CANCELLED' : w.status, w.createdAt, w.expiresAt, w.phone ?? '', w.email ?? ''])
  ], 'cards.csv');
  return NextResponse.json({
    wallets: wallets.map((w) => ({
      id: w.id, cardNo: w.cardNo, guestName: w.guestName, roomOrRef: w.roomOrRef, company: w.company,
      balance: fmt(w.balance), initial: fmt(w.initial), status: w.status,
      stopReason: w.stopReason, phone: w.phone, email: w.email, expiresAt: w.expiresAt, phones: w.phones
    })),
    count,
    page,
    pages: Math.max(1, Math.ceil(count / PAGE)),
    totals: totals.map((t) => ({ company: t.company, passes: Number(t.passes ?? 0), balance: fmt(t.balance ?? 0) }))
  });
}
