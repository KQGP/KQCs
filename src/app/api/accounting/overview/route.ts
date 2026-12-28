import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';

export const dynamic = 'force-dynamic';

type TotalsRow = {
  issued: Prisma.Decimal | string | number;
  gross: Prisma.Decimal | string | number;
  reversed: Prisma.Decimal | string | number;
  unspent_credit: Prisma.Decimal | string | number;
  owed_to_restaurants: Prisma.Decimal | string | number;
};

const n = (value: unknown) => Number(value ?? 0);

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']);
  if (g.res) return g.res;

  try {
    const url = new URL(req.url);
    const { from, to, start, end } = parseRange(
      url.searchParams.get('from'),
      url.searchParams.get('to')
    );

    // This endpoint serves the minimal operational Meal Totals page.
    // It deliberately does not read the removed general-ledger/journal tables.
    const [row] = await prisma.$queryRaw<TotalsRow[]>(Prisma.sql`
      WITH period_transactions AS (
        SELECT type, amount
        FROM transactions
        WHERE status = 'APPROVED'
          AND created_at >= ${start}
          AND created_at <= ${end}
      ),
      transaction_totals AS (
        SELECT
          COALESCE(SUM(amount) FILTER (WHERE type = 'ISSUANCE'), 0) AS issued,
          COALESCE(SUM(amount) FILTER (WHERE type = 'REDEMPTION'), 0) AS gross,
          COALESCE(SUM(amount) FILTER (WHERE type = 'REVERSAL'), 0) AS reversed
        FROM period_transactions
      ),
      wallet_totals AS (
        SELECT COALESCE(SUM(current_balance), 0) AS unspent_credit
        FROM guest_wallets
        WHERE expires_at > NOW()
          AND status IN ('ACTIVE', 'SUSPENDED')
          AND COALESCE(stop_reason, '') <> 'CANCELLED'
      ),
      restaurant_totals AS (
        SELECT COALESCE(SUM(payable_balance), 0) AS owed_to_restaurants
        FROM restaurants
      )
      SELECT
        t.issued,
        t.gross,
        t.reversed,
        w.unspent_credit,
        r.owed_to_restaurants
      FROM transaction_totals t
      CROSS JOIN wallet_totals w
      CROSS JOIN restaurant_totals r
    `);

    const issued = n(row?.issued);
    const consumed = n(row?.gross) - n(row?.reversed);

    return NextResponse.json({
      from,
      to,
      issued,
      consumed,
      unspentCredit: n(row?.unspent_credit),
      owedToRestaurants: n(row?.owed_to_restaurants)
    });
  } catch (error) {
    console.error('meal totals query failed', error);
    return NextResponse.json(
      { error: 'Failed to load meal totals' },
      { status: 500 }
    );
  }
}
