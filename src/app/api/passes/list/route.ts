import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';
const PAGE = 50;

type ListRow = {
  count: number;
  wallets: {
    id: string;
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
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const offset = (page - 1) * PAGE;

  const conds: Prisma.Sql[] = [];
  if (statusParam === 'active') conds.push(Prisma.sql`w.status = 'ACTIVE' AND w.expires_at > NOW()`);
  else if (statusParam === 'paused') conds.push(Prisma.sql`w.status = 'SUSPENDED' AND COALESCE(w.stop_reason, '') <> 'CANCELLED' AND w.expires_at > NOW()`);
  else if (statusParam === 'expired') conds.push(Prisma.sql`(w.status = 'EXPIRED' OR (w.expires_at <= NOW() AND COALESCE(w.stop_reason, '') <> 'CANCELLED'))`);
  else if (statusParam === 'cancelled') conds.push(Prisma.sql`w.status = 'SUSPENDED' AND w.stop_reason = 'CANCELLED'`);
  else conds.push(Prisma.sql`TRUE`);

  if (q) {
    const like = `%${q}%`;
    conds.push(Prisma.sql`(w.guest_name ILIKE ${like} OR w.room_or_ref ILIKE ${like} OR c.name ILIKE ${like} OR COALESCE(w.phone, '') ILIKE ${like} OR COALESCE(w.email, '') ILIKE ${like})`);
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
        SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC, x.id DESC), '[]'::json)
        FROM (
          SELECT
            w.id::text AS id,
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
            w.created_at
          FROM guest_wallets w
          JOIN companies c ON c.id = w.company_id
          WHERE ${whereSql}
          ORDER BY w.created_at DESC, w.id DESC
          LIMIT ${PAGE} OFFSET ${offset}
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
  return NextResponse.json({
    wallets: wallets.map((w) => ({
      id: w.id, guestName: w.guestName, roomOrRef: w.roomOrRef, company: w.company,
      balance: fmt(w.balance), initial: fmt(w.initial), status: w.status,
      stopReason: w.stopReason, phone: w.phone, email: w.email, expiresAt: w.expiresAt, phones: w.phones
    })),
    count,
    page,
    pages: Math.max(1, Math.ceil(count / PAGE)),
    totals: totals.map((t) => ({ company: t.company, passes: Number(t.passes ?? 0), balance: fmt(t.balance ?? 0) }))
  });
}
