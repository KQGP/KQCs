import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { cashierGuard } from '@/lib/auth';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

type PayRow = {
  owed: number | string;
  paid_total: number | string;
  rows: { id: string; number: number; at: string; amount: number | string; note: string | null }[];
};

export async function GET() {
  const g = await cashierGuard(); if (g.res) return g.res;
  const [res] = await prisma.$queryRaw<PayRow[]>(Prisma.sql`
    SELECT
      (SELECT payable_balance FROM restaurants WHERE id = ${g.r.id}::uuid) AS owed,
      (SELECT COALESCE(SUM(amount), 0) FROM settlements WHERE restaurant_id = ${g.r.id}::uuid AND voided_at IS NULL) AS paid_total,
      (
        SELECT COALESCE(json_agg(x ORDER BY x.number DESC), '[]'::json)
        FROM (
          SELECT id::text AS id, number, created_at AS at, amount, note
          FROM settlements
          WHERE restaurant_id = ${g.r.id}::uuid AND voided_at IS NULL
          ORDER BY number DESC
          LIMIT 200
        ) x
      ) AS rows
  `);
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  return NextResponse.json({
    restaurant: g.r.name,
    owed: fmt(res?.owed ?? 0),
    paidTotal: fmt(res?.paid_total ?? 0),
    rows: rows.map((s) => ({ ...s, amount: fmt(s.amount) }))
  });
}
