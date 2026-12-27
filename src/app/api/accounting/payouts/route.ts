import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

type PayoutsRow = {
  total: number | string;
  rows: { id: string; number: number; at: string; restaurant: string; amount: number | string; note: string | null; by: string | null; voided: boolean }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const { start, end } = parseRange(u.get('from') ?? '1970-01-01', u.get('to') ?? '2999-12-31');
  const restaurantId = u.get('restaurantId') ?? '';
  const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const conds: Prisma.Sql[] = [Prisma.sql`s.created_at >= ${start}`, Prisma.sql`s.created_at <= ${end}`];
  if (restaurantId && isUuid(restaurantId)) conds.push(Prisma.sql`s.restaurant_id = ${restaurantId}::uuid`);
  const whereSql = Prisma.join(conds, ' AND ');

  const [res] = await prisma.$queryRaw<PayoutsRow[]>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM(s.amount), 0) FROM settlements s WHERE ${whereSql} AND s.voided_at IS NULL) AS total,
      (
        SELECT COALESCE(json_agg(x ORDER BY x.number DESC), '[]'::json)
        FROM (
          SELECT s.id::text AS id, s.number, s.created_at AS at, r.name AS restaurant, s.amount, s.note, s.created_by AS "by", s.voided_at IS NOT NULL AS voided
          FROM settlements s
          JOIN restaurants r ON r.id = s.restaurant_id
          WHERE ${whereSql}
          ORDER BY s.number DESC
          LIMIT 300
        ) x
      ) AS rows
  `);

  const rows = Array.isArray(res?.rows) ? res.rows : [];
  return NextResponse.json({
    total: fmt(res?.total ?? 0),
    rows: rows.map((s) => ({ ...s, amount: fmt(s.amount) }))
  });
}
