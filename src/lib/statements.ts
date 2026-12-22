import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { D, fmt } from './money';

export type Line = { id: string; at: Date; guest: string; room: string; restaurant: string; kind: 'Purchase' | 'Reversal'; amount: string };

/**
 * Net purchase lines for a period. A purchase that was reversed inside the same period is left out (net zero);
 * a reversal of an earlier period's purchase shows as a negative line, so period totals always add up.
 */
export async function statementLines(kind: 'company' | 'restaurant', id: string, start: Date, end: Date): Promise<Line[]> {
  const fa = kind === 'company' ? Prisma.sql`AND w.company_id = ${id}::uuid` : Prisma.sql`AND t.restaurant_id = ${id}::uuid`;
  const fb = kind === 'company' ? Prisma.sql`AND w.company_id = ${id}::uuid` : Prisma.sql`AND rv.restaurant_id = ${id}::uuid`;
  const rows = await prisma.$queryRaw<{ id: string; created_at: Date; guest_name: string; room_or_ref: string; restaurant: string; kind: string; amount: Prisma.Decimal }[]>(Prisma.sql`
    SELECT t.id::text AS id, t.created_at, w.guest_name, w.room_or_ref, r.name AS restaurant, 'Purchase' AS kind, t.amount
    FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id JOIN restaurants r ON r.id = t.restaurant_id
    LEFT JOIN transactions rv ON rv.reverses_id = t.id
    WHERE t.type = 'REDEMPTION' AND t.status = 'APPROVED' AND t.created_at BETWEEN ${start} AND ${end} AND (rv.id IS NULL OR rv.created_at > ${end}) ${fa}
    UNION ALL
    SELECT rv.id::text, rv.created_at, w.guest_name, w.room_or_ref, r.name, 'Reversal', -rv.amount
    FROM transactions rv JOIN transactions t ON t.id = rv.reverses_id JOIN guest_wallets w ON w.id = rv.wallet_id JOIN restaurants r ON r.id = rv.restaurant_id
    WHERE rv.type = 'REVERSAL' AND rv.created_at BETWEEN ${start} AND ${end} AND t.created_at < ${start} ${fb}
    ORDER BY created_at`);
  return rows.map((r) => ({ id: r.id, at: r.created_at, guest: r.guest_name, room: r.room_or_ref, restaurant: r.restaurant, kind: r.kind as Line['kind'], amount: fmt(r.amount) }));
}

export const sumLines = (lines: { amount: string }[]) => lines.reduce((s, l) => s.plus(l.amount), D(0));

/** What was owed to a merchant at a given moment: all net purchases up to then minus all payouts up to then. */
export async function restaurantOwedAt(id: string, at: Date) {
  const [row] = await prisma.$queryRaw<{ s: Prisma.Decimal | null }[]>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM(CASE WHEN type = 'REVERSAL' THEN -amount ELSE amount END), 0)
       FROM transactions
       WHERE restaurant_id = ${id}::uuid AND status = 'APPROVED' AND type IN ('REDEMPTION', 'REVERSAL') AND created_at <= ${at})
      -
      (SELECT COALESCE(SUM(amount), 0)
       FROM settlements
       WHERE restaurant_id = ${id}::uuid AND created_at <= ${at})
      AS s
  `);
  return D(row?.s ?? 0);
}
