import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { D, fmt } from './money';
import { parseRange, riyadhDate } from './dates';

/**
 * Two kinds of account: a company owes us for what its guests spent; we owe a partner for what was spent there.
 * Balance = purchases - reversals - payments. It is always computed, never stored, so it cannot drift.
 */
export type Kind = 'company' | 'partner';
export const isKind = (k: unknown): k is Kind => k === 'company' || k === 'partner';
export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const SIDE = {
  company: { table: Prisma.raw('companies'), charge: Prisma.raw('w.company_id'), paid: Prisma.raw('company_id') },
  partner: { table: Prisma.raw('restaurants'), charge: Prisma.raw('t.restaurant_id'), paid: Prisma.raw('restaurant_id') }
};
const CHARGES = Prisma.sql`transactions t JOIN guest_wallets w ON w.id = t.wallet_id`;
const IS_CHARGE = Prisma.sql`t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL')`;
const SIGNED = Prisma.sql`CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END`;

/** Payments settle finished days only, so a closed period never changes afterwards. */
export const yesterday = () => riyadhDate(new Date(Date.now() - 86400_000));

export type Account = { id: string; name: string; active: boolean; balance: string; closedTo: string | null };

/** Every account of one kind with its balance, or just one of them. */
export async function accounts(kind: Kind, id?: string, db: Prisma.TransactionClient = prisma): Promise<Account[]> {
  const s = SIDE[kind];
  const one = (col: Prisma.Sql) => (id ? Prisma.sql`AND ${col} = ${id}::uuid` : Prisma.empty);
  const rows = await db.$queryRaw<{ id: string; name: string; active: boolean; balance: Prisma.Decimal; closed_to: string | null }[]>(Prisma.sql`
    SELECT a.id::text AS id, a.name, a.active, COALESCE(c.total, 0) - COALESCE(p.total, 0) AS balance, to_char(p.closed_to, 'YYYY-MM-DD') AS closed_to
    FROM ${s.table} a
    LEFT JOIN (SELECT ${s.charge} AS id, SUM(${SIGNED}) AS total FROM ${CHARGES} WHERE ${IS_CHARGE} ${one(s.charge)} GROUP BY 1) c ON c.id = a.id
    LEFT JOIN (SELECT ${s.paid} AS id, SUM(amount) AS total, MAX(period_to) AS closed_to FROM payments
               WHERE voided_at IS NULL AND ${s.paid} IS NOT NULL ${one(s.paid)} GROUP BY 1) p ON p.id = a.id
    ${id ? Prisma.sql`WHERE a.id = ${id}::uuid` : Prisma.empty}
    ORDER BY balance DESC, a.name`);
  return rows.map((r) => ({ id: r.id, name: r.name, active: r.active, balance: fmt(r.balance), closedTo: r.closed_to }));
}

/** What is still to be paid for everything up to the end of `upTo`. */
export async function dueUpTo(kind: Kind, id: string, upTo: string, db: Prisma.TransactionClient = prisma) {
  const s = SIDE[kind];
  const { end } = parseRange(upTo, upTo);
  const [r] = await db.$queryRaw<{ due: Prisma.Decimal }[]>(Prisma.sql`
    SELECT (SELECT COALESCE(SUM(${SIGNED}), 0) FROM ${CHARGES} WHERE ${IS_CHARGE} AND ${s.charge} = ${id}::uuid AND t.created_at <= ${end})
         - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE voided_at IS NULL AND ${s.paid} = ${id}::uuid) AS due`);
  return D(r.due);
}

function checkDate(upTo: string, closedTo: string | null) {
  if (!/^\d{4}-\d\d-\d\d$/.test(upTo) || isNaN(Date.parse(upTo))) throw new Error('Choose the date to settle up to');
  if (upTo > yesterday()) throw new Error('Settle up to yesterday or earlier: today is not finished yet');
  if (closedTo && upTo < closedTo) throw new Error(`This account is already settled up to ${closedTo}`);
}

export async function registerPayment(p: { kind: Kind; id: string; amount: string; upTo: string; reference: string; actor: string }) {
  if (!isUuid(p.id)) throw new Error('Account not found');
  const amt = (() => { try { return D(p.amount); } catch { return D(0); } })();
  if (!amt.gt(0) || amt.decimalPlaces() > 2) throw new Error('Enter a valid amount');
  return prisma.$transaction(async (tx) => {
    // Locking the account makes two people paying it at once queue up.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM ${SIDE[p.kind].table} WHERE id = ${p.id}::uuid FOR UPDATE`);
    const [a] = await accounts(p.kind, p.id, tx);
    if (!a) throw new Error('Account not found');
    checkDate(p.upTo, a.closedTo);
    const due = await dueUpTo(p.kind, p.id, p.upTo, tx);
    if (amt.gt(due)) throw new Error(`That is more than what is due up to ${p.upTo} (${fmt(due)} SAR)`);
    const row = await tx.payment.create({
      data: {
        ...(p.kind === 'company' ? { companyId: p.id } : { restaurantId: p.id }),
        amount: amt, periodTo: new Date(p.upTo), reference: p.reference || null, createdBy: p.actor
      }
    });
    return { id: row.id, name: a.name, remaining: fmt(due.minus(amt)) };
  }, { maxWait: 10_000, timeout: 20_000 });
}

export type StatementLine = {
  id: string; at: string; type: 'PURCHASE' | 'REVERSAL' | 'PAYMENT'; amount: string; balance: string;
  guest: string | null; room: string | null; partner: string | null;
  reference: string | null; periodTo: string | null; voidReason: string | null; voided: boolean;
};

/** Opening balance, every purchase, reversal and payment dated in the period, and the closing balance. */
export async function statement(kind: Kind, id: string, fromQ: string | null, toQ: string | null) {
  if (!isUuid(id)) throw new Error('Account not found');
  const [a] = await accounts(kind, id);
  if (!a) throw new Error('Account not found');
  const { from, to, start, end } = parseRange(fromQ, toQ);
  const s = SIDE[kind];
  const before = Prisma.sql`
    SELECT (SELECT COALESCE(SUM(${SIGNED}), 0) FROM ${CHARGES} WHERE ${IS_CHARGE} AND ${s.charge} = ${id}::uuid AND t.created_at < ${start})
         - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE voided_at IS NULL AND ${s.paid} = ${id}::uuid AND created_at < ${start}) AS opening`;
  const [[o], rows] = await Promise.all([
    prisma.$queryRaw<{ opening: Prisma.Decimal }[]>(before),
    prisma.$queryRaw<(Omit<StatementLine, 'at' | 'amount' | 'balance'> & { at: Date; amount: Prisma.Decimal })[]>(Prisma.sql`
      SELECT t.id::text AS id, t.created_at AS at, CASE WHEN t.type = 'REVERSAL' THEN 'REVERSAL' ELSE 'PURCHASE' END AS type, ${SIGNED} AS amount,
             w.guest_name AS guest, w.room_or_ref AS room, r.name AS partner,
             NULL::text AS reference, NULL::text AS "periodTo", NULL::text AS "voidReason", false AS voided
      FROM ${CHARGES} JOIN restaurants r ON r.id = t.restaurant_id
      WHERE ${IS_CHARGE} AND ${s.charge} = ${id}::uuid AND t.created_at BETWEEN ${start} AND ${end}
      UNION ALL
      SELECT id::text, created_at, 'PAYMENT', -amount, NULL, NULL, NULL, reference, to_char(period_to, 'YYYY-MM-DD'), void_reason, voided_at IS NOT NULL
      FROM payments WHERE ${s.paid} = ${id}::uuid AND created_at BETWEEN ${start} AND ${end}
      ORDER BY at, id`)
  ]);

  let running = D(o.opening), purchases = D(0), paid = D(0);
  const lines: StatementLine[] = rows.map((r) => {
    if (!r.voided) {
      running = running.plus(r.amount);
      if (r.type === 'PAYMENT') paid = paid.minus(r.amount); else purchases = purchases.plus(r.amount);
    }
    return { ...r, at: r.at.toISOString(), amount: fmt(r.amount), balance: fmt(running) };
  });
  return { kind, account: a, from, to, opening: fmt(o.opening), purchases: fmt(purchases), paid: fmt(paid), closing: fmt(running), lines };
}
