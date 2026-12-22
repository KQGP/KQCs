import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

type ListRow = {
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
  }[];
  totals: { company: string; passes: number; balance: number | string }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  const all = new URL(req.url).searchParams.get('status') === 'all';
  const filter = all
    ? Prisma.sql`TRUE`
    : Prisma.sql`w.status = 'ACTIVE' AND w.expires_at > NOW()`;

  const [row] = await prisma.$queryRaw<ListRow[]>(Prisma.sql`
    SELECT
      (
        SELECT COALESCE(json_agg(x ORDER BY x.created_at DESC), '[]'::json)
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
            w.created_at
          FROM guest_wallets w
          JOIN companies c ON c.id = w.company_id
          WHERE ${filter}
          ORDER BY w.created_at DESC
          LIMIT 500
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

  const wallets = Array.isArray(row?.wallets) ? row.wallets : [];
  const totals = Array.isArray(row?.totals) ? row.totals : [];
  return NextResponse.json({
    wallets: wallets.map((w) => ({
      id: w.id, guestName: w.guestName, roomOrRef: w.roomOrRef, company: w.company,
      balance: fmt(w.balance), initial: fmt(w.initial), status: w.status,
      stopReason: w.stopReason, phone: w.phone, email: w.email, expiresAt: w.expiresAt
    })),
    totals: totals.map((t) => ({ company: t.company, passes: Number(t.passes ?? 0), balance: fmt(t.balance ?? 0) }))
  });
}
