import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { D, fmt } from './money';

export type Line = { id: string; at: Date; guest: string; room: string; cardNo: number; restaurant: string; kind: 'Purchase' | 'Reversal'; amount: string };

/**
 * Net purchase lines for a period. A purchase that was reversed inside the same period is left out (net zero);
 * a reversal of an earlier period's purchase shows as a negative line, so period totals always add up.
 */
export async function statementLines(kind: 'company' | 'restaurant', id: string, start: Date, end: Date): Promise<Line[]> {
  const fa = kind === 'company' ? Prisma.sql`AND w.company_id = ${id}::uuid` : Prisma.sql`AND t.restaurant_id = ${id}::uuid`;
  const fb = kind === 'company' ? Prisma.sql`AND w.company_id = ${id}::uuid` : Prisma.sql`AND rv.restaurant_id = ${id}::uuid`;
  const rows = await prisma.$queryRaw<{ id: string; created_at: Date; guest_name: string; room_or_ref: string; card_no: number; restaurant: string; kind: string; amount: Prisma.Decimal }[]>(Prisma.sql`
    SELECT t.id::text AS id, t.created_at, w.guest_name, w.room_or_ref, w.card_no, r.name AS restaurant, 'Purchase' AS kind, t.amount
    FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id JOIN restaurants r ON r.id = t.restaurant_id
    LEFT JOIN transactions rv ON rv.reverses_id = t.id
    WHERE t.type = 'REDEMPTION' AND t.status = 'APPROVED' AND t.created_at BETWEEN ${start} AND ${end} AND (rv.id IS NULL OR rv.created_at > ${end}) ${fa}
    UNION ALL
    SELECT rv.id::text, rv.created_at, w.guest_name, w.room_or_ref, w.card_no, r.name, 'Reversal', -rv.amount
    FROM transactions rv JOIN transactions t ON t.id = rv.reverses_id JOIN guest_wallets w ON w.id = rv.wallet_id JOIN restaurants r ON r.id = rv.restaurant_id
    WHERE rv.type = 'REVERSAL' AND rv.created_at BETWEEN ${start} AND ${end} AND t.created_at < ${start} ${fb}
    ORDER BY created_at`);
  return rows.map((r) => ({ id: r.id, at: r.created_at, guest: r.guest_name, room: r.room_or_ref, cardNo: r.card_no, restaurant: r.restaurant, kind: r.kind as Line['kind'], amount: fmt(r.amount) }));
}

export const sumLines = (lines: { amount: string }[]) => lines.reduce((s, l) => s.plus(l.amount), D(0));

/** Everything a company has not been billed for, up to `end`. A purchase reversed before billing nets to nothing. */
export async function unbilledItems(companyId: string, end: Date, db: Prisma.TransactionClient = prisma) {
  const rows = await db.$queryRaw<{ id: string; created_at: Date; guest_name: string; room_or_ref: string; card_no: number; restaurant: string; type: string; amount: Prisma.Decimal; cancels: string | null }[]>(Prisma.sql`
    SELECT t.id::text AS id, t.created_at, w.guest_name, w.room_or_ref, w.card_no, r.name AS restaurant, t.type::text AS type, t.amount, t.reverses_id::text AS cancels
    FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id JOIN restaurants r ON r.id = t.restaurant_id
    WHERE w.company_id = ${companyId}::uuid AND t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL') AND t.created_at <= ${end}
      AND NOT EXISTS (SELECT 1 FROM billed_transactions b WHERE b.transaction_id = t.id)
    ORDER BY t.created_at`);
  const open = new Set(rows.map((r) => r.id));
  const netted = new Set(rows.filter((r) => r.cancels && open.has(r.cancels)).flatMap((r) => [r.id, r.cancels!]));
  const lines: Line[] = rows.filter((r) => !netted.has(r.id)).map((r) => ({
    id: r.id, at: r.created_at, guest: r.guest_name, room: r.room_or_ref, cardNo: r.card_no, restaurant: r.restaurant,
    kind: r.type === 'REVERSAL' ? 'Reversal' : 'Purchase', amount: fmt(r.type === 'REVERSAL' ? D(r.amount).neg() : r.amount)
  }));
  return { ids: rows.map((r) => r.id), lines, total: sumLines(lines) };
}
