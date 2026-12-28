import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
export const dynamic = 'force-dynamic';
const n = (v: unknown) => Number(v ?? 0);

type OverviewRow = {
  issued: Prisma.Decimal | string | number;
  gross: Prisma.Decimal | string | number;
  reversed: Prisma.Decimal | string | number;
  voided: Prisma.Decimal | string | number;
  purchases: number;
  reversals: number;
  passes: number;
  liability: Prisma.Decimal | string | number;
  paused_credit: Prisma.Decimal | string | number;
  payable: Prisma.Decimal | string | number;
  paid_out: Prisma.Decimal | string | number;
  receivables: Prisma.Decimal | string | number;
  receivables_count: number;
  invoiced: Prisma.Decimal | string | number;
  unbilled: Prisma.Decimal | string | number;
  series: { k: string; net: number; purchases: number }[];
  top_restaurants: { name: string; net: number; purchases: number }[];
  top_companies: { name: string; net: number; purchases: number }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const u = new URL(req.url);
    const { from, to, start, end } = parseRange(u.searchParams.get('from'), u.searchParams.get('to'));
    const days = Math.round((end.getTime() - start.getTime()) / 86400_000);
    const byMonth = days > 62;
    const bucketFmt = Prisma.raw(byMonth ? "'YYYY-MM'" : "'YYYY-MM-DD'");

    // Single round-trip CTE query so PgBouncer/serverless poolers never stall or exhaust connections.
    const [row] = await prisma.$queryRaw<OverviewRow[]>(Prisma.sql`
      WITH tx_period AS (
        SELECT type, amount, created_at, restaurant_id, wallet_id
        FROM transactions
        WHERE status = 'APPROVED' AND created_at >= ${start} AND created_at <= ${end}
      ),
      agg AS (
        SELECT
          COALESCE(SUM(amount) FILTER (WHERE type = 'ISSUANCE'), 0) AS issued,
          COALESCE(SUM(amount) FILTER (WHERE type = 'REDEMPTION'), 0) AS gross,
          COALESCE(SUM(amount) FILTER (WHERE type = 'REVERSAL'), 0) AS reversed,
          COALESCE(SUM(amount) FILTER (WHERE type = 'EXPIRY_VOID'), 0) AS voided,
          (COUNT(*) FILTER (WHERE type = 'REDEMPTION'))::int AS purchases,
          (COUNT(*) FILTER (WHERE type = 'REVERSAL'))::int AS reversals
        FROM tx_period
      ),
      series AS (
        SELECT COALESCE(json_agg(s ORDER BY s.k), '[]'::json) AS rows
        FROM (
          SELECT to_char(timezone('Asia/Riyadh', created_at), ${bucketFmt}) AS k,
                 SUM(CASE WHEN type = 'REVERSAL' THEN -amount ELSE amount END) AS net,
                 (COUNT(*) FILTER (WHERE type = 'REDEMPTION'))::int AS purchases
          FROM tx_period
          WHERE type IN ('REDEMPTION', 'REVERSAL')
          GROUP BY 1
        ) s
      ),
      top_r AS (
        SELECT COALESCE(json_agg(x ORDER BY x.net DESC), '[]'::json) AS rows
        FROM (
          SELECT r.name,
                 SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END) AS net,
                 (COUNT(*) FILTER (WHERE t.type = 'REDEMPTION'))::int AS purchases
          FROM tx_period t
          JOIN restaurants r ON r.id = t.restaurant_id
          WHERE t.type IN ('REDEMPTION', 'REVERSAL')
          GROUP BY r.name
          ORDER BY net DESC
          LIMIT 5
        ) x
      ),
      top_c AS (
        SELECT COALESCE(json_agg(x ORDER BY x.net DESC), '[]'::json) AS rows
        FROM (
          SELECT c.name,
                 SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END) AS net,
                 (COUNT(*) FILTER (WHERE t.type = 'REDEMPTION'))::int AS purchases
          FROM tx_period t
          JOIN guest_wallets w ON w.id = t.wallet_id
          JOIN companies c ON c.id = w.company_id
          WHERE t.type IN ('REDEMPTION', 'REVERSAL')
          GROUP BY c.name
          ORDER BY net DESC
          LIMIT 5
        ) x
      ),
      liability AS (
        SELECT
          COALESCE(SUM(current_balance), 0) AS total,
          COALESCE(SUM(current_balance) FILTER (WHERE status = 'SUSPENDED'), 0) AS paused
        FROM guest_wallets
        WHERE expires_at > NOW()
          AND status IN ('ACTIVE', 'SUSPENDED')
          AND COALESCE(stop_reason, '') <> 'CANCELLED'
      )
      SELECT
        a.issued, a.gross, a.reversed, a.voided, a.purchases, a.reversals,
        (SELECT COUNT(*)::int FROM guest_wallets WHERE created_at >= ${start} AND created_at <= ${end}) AS passes,
        l.total AS liability,
        l.paused AS paused_credit,
        (SELECT COALESCE(SUM(payable_balance), 0) FROM restaurants) AS payable,
        (SELECT COALESCE(SUM(amount), 0) FROM settlements WHERE voided_at IS NULL AND created_at >= ${start} AND created_at <= ${end}) AS paid_out,
        (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE status = 'ISSUED') AS receivables,
        (SELECT COUNT(*)::int FROM invoices WHERE status = 'ISSUED') AS receivables_count,
        (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE status <> 'VOID' AND created_at >= ${start} AND created_at <= ${end}) AS invoiced,
        (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines WHERE account_code = '1150') AS unbilled,
        s.rows AS series,
        tr.rows AS top_restaurants,
        tc.rows AS top_companies
      FROM agg a, liability l, series s, top_r tr, top_c tc
    `);

    const series = Array.isArray(row?.series) ? row.series : [];
    const topRestaurants = Array.isArray(row?.top_restaurants) ? row.top_restaurants : [];
    const topCompanies = Array.isArray(row?.top_companies) ? row.top_companies : [];

    // fill empty days so the chart shows gaps honestly
    const map = new Map(series.map((s) => [s.k, s]));
    const points: { label: string; value: number; purchases: number }[] = [];
    if (byMonth) series.forEach((s) => points.push({ label: s.k, value: n(s.net), purchases: n(s.purchases) }));
    else for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d = new Date(d.getTime() + 86400_000)) {
      const k = d.toISOString().slice(0, 10); const s = map.get(k);
      points.push({ label: k, value: n(s?.net), purchases: n(s?.purchases) });
    }
    const net = n(row?.gross) - n(row?.reversed);
    return NextResponse.json({
      from, to,
      passesIssued: n(row?.passes),
      issued: n(row?.issued),
      consumed: net,
      purchases: n(row?.purchases) - n(row?.reversals),
      reversed: n(row?.reversed),
      voided: n(row?.voided),
      unspentCredit: n(row?.liability),
      pausedCredit: n(row?.paused_credit),
      owedToRestaurants: n(row?.payable),
      paidOut: n(row?.paid_out),
      receivables: n(row?.receivables),
      receivablesCount: n(row?.receivables_count),
      invoiced: n(row?.invoiced),
      unbilled: n(row?.unbilled),
      points, byMonth,
      topRestaurants: topRestaurants.map((r) => ({ name: r.name, net: n(r.net), purchases: n(r.purchases) })),
      topCompanies: topCompanies.map((r) => ({ name: r.name, net: n(r.net), purchases: n(r.purchases) }))
    });
  } catch (e) {
    console.error('overview query failed', e);
    return NextResponse.json({ error: 'Failed to load overview data' }, { status: 500 });
  }
}
