import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { cashierGuard, getSession } from '@/lib/auth';
export const dynamic = 'force-dynamic';

/**
 * A tiny "did anything change?" stamp that open pages poll every few seconds. Pages reload their data only when it changes.
 * The recent-row counts catch a row that commits after a newer one (its timestamp alone would not move the maximum).
 */
export async function GET(req: Request) {
  const since = Prisma.sql`date_trunc('hour', now()) - interval '1 hour'`;
  let query: Prisma.Sql;
  if (new URL(req.url).searchParams.get('as') === 'cashier') {
    const g = await cashierGuard(); if (g.res) return g.res;
    const mine = Prisma.sql`restaurant_id = ${g.r.id}::uuid`;
    query = Prisma.sql`SELECT concat_ws('|',
      (SELECT max(created_at) FROM transactions WHERE ${mine}),
      (SELECT count(*) FROM transactions WHERE ${mine} AND created_at >= ${since}),
      (SELECT max(created_at) FROM settlements WHERE ${mine}),
      (SELECT max(voided_at) FROM settlements WHERE ${mine}),
      -- A card paused, cancelled or expired after a recent charge here (its Undo button must go).
      (SELECT concat_ws(':', max(w.updated_at), count(*) FILTER (WHERE w.expires_at <= now()))
         FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id
        WHERE t.restaurant_id = ${g.r.id}::uuid AND t.created_at >= now() - interval '11 minutes')) AS v`;
  } else {
    if (!(await getSession())) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    // Payments and credit land in transactions; every staff action (stop, extend, invoice, payout...) lands in audit_log.
    query = Prisma.sql`SELECT concat_ws('|',
      (SELECT max(created_at) FROM transactions),
      (SELECT count(*) FROM transactions WHERE created_at >= ${since}),
      (SELECT max(created_at) FROM audit_log),
      (SELECT count(*) FROM audit_log WHERE created_at >= ${since}),
      -- A card saved on, or removed from, a phone writes no transaction or audit entry.
      (SELECT concat_ws(':', count(*), sum(qr_version), max(added_at)) FROM device_cards),
      -- A card running out of time changes nothing in the database by itself.
      (SELECT max(expires_at) FROM guest_wallets WHERE expires_at <= now())) AS v`;
  }
  const [row] = await prisma.$queryRaw<{ v: string }[]>(query);
  return NextResponse.json({ v: row?.v ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}
