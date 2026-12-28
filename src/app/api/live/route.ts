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
      ${g.r.userName === null ? Prisma.sql`(SELECT concat(max(created_at), max(voided_at)) FROM payments WHERE ${mine})` : Prisma.sql`NULL`}) AS v`;
  } else {
    if (!(await getSession())) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    // Payments and credit land in transactions; every staff action (stop, extend, payment...) lands in audit_log.
    query = Prisma.sql`SELECT concat_ws('|',
      (SELECT max(created_at) FROM transactions),
      (SELECT count(*) FROM transactions WHERE created_at >= ${since}),
      (SELECT max(created_at) FROM audit_log),
      (SELECT count(*) FROM audit_log WHERE created_at >= ${since})) AS v`;
  }
  const [row] = await prisma.$queryRaw<{ v: string }[]>(query);
  return NextResponse.json({ v: row?.v ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}
