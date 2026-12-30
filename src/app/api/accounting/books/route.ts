import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { csvResponse } from '@/lib/csv';
import { parseRange, riyadhDate } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

type Dec = Prisma.Decimal;
type Acc = { code: string; name_en: string; name_ar: string; type: string; control: boolean };
const DEBIT_SIDE = ['ASSET', 'EXPENSE'];
const fail = (e: unknown) => NextResponse.json({ error: publicError(e) }, { status: 400 });
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const day = (s: string) => Prisma.sql`${s}::date`;

const accounts = () => prisma.$queryRaw<Acc[]>`SELECT code, name_en, name_ar, type, control FROM accounts ORDER BY code`;

/** Debit minus credit per account, for entries dated in [from, to]. */
async function balances(from: string | null, to: string) {
  const rows = await prisma.$queryRaw<{ code: string; net: Dec }[]>(Prisma.sql`
    SELECT l.account_code AS code, SUM(l.debit - l.credit) AS net
    FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
    WHERE e.entry_date <= ${day(to)} ${from ? Prisma.sql`AND e.entry_date >= ${day(from)}` : Prisma.empty}
    GROUP BY 1`);
  return new Map(rows.map((r) => [r.code, D(r.net)]));
}

/** Proof that the books agree with the operational records. Every row should read zero differences. */
async function checks() {
  const count = async (q: Prisma.Sql) => (await prisma.$queryRaw<{ n: number }[]>(q))[0].n;
  return [
    { key: 'balanced', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM (SELECT entry_id FROM journal_lines GROUP BY 1 HAVING SUM(debit) <> SUM(credit)) x`) },
    { key: 'posted', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM transactions t WHERE t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL')
        AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.source IN ('PURCHASE', 'REVERSAL') AND e.source_id = t.id::text)`) },
    { key: 'partners', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM restaurants r
        LEFT JOIN (SELECT restaurant_id, SUM(credit - debit) AS v FROM journal_lines WHERE account_code = '2000' GROUP BY 1) g ON g.restaurant_id = r.id
        WHERE COALESCE(g.v, 0) <> r.payable_balance`) },
    { key: 'receivable', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM companies c
        WHERE (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines WHERE account_code = '1100' AND company_id = c.id)
           <> (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE company_id = c.id AND status = 'ISSUED')`) },
    { key: 'unbilled', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM companies c
        WHERE (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines WHERE account_code = '1150' AND company_id = c.id)
           <> (SELECT COALESCE(SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END), 0)
               FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id
               WHERE w.company_id = c.id AND t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL')
                 AND NOT EXISTS (SELECT 1 FROM billed_transactions b WHERE b.transaction_id = t.id))`) },
    // A reversal with a note did not return credit to the coupon.
    { key: 'coupons', bad: await count(Prisma.sql`SELECT COUNT(*)::int AS n FROM guest_wallets w
        WHERE w.current_balance <> (SELECT COALESCE(SUM(CASE
            WHEN t.type = 'ISSUANCE' THEN t.amount WHEN t.type = 'REVERSAL' AND t.decline_reason IS NULL THEN t.amount
            WHEN t.type IN ('REDEMPTION', 'EXPIRY_VOID') THEN -t.amount ELSE 0 END), 0)
          FROM transactions t WHERE t.wallet_id = w.id AND t.status = 'APPROVED')`) }
  ];
}

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const u = new URL(req.url).searchParams;
    const report = u.get('report') ?? 'trial';
    const { from, to } = parseRange(u.get('from'), u.get('to'));
    if (!isDate(from) || !isDate(to)) throw new Error('Invalid date');
    const csv = u.get('format') === 'csv';
    const list = await accounts();
    const [state] = await prisma.$queryRaw<{ lock: string | null }[]>`SELECT to_char(lock_date, 'YYYY-MM-DD') AS lock FROM books_state WHERE id = 1`;
    const base = { accounts: list, lockDate: state?.lock ?? null };

    if (report === 'checks') return NextResponse.json({ ...base, checks: await checks() });

    if (report === 'trial') {
      const b = await balances(null, to);
      const rows = list.filter((a) => b.has(a.code)).map((a) => { const n = b.get(a.code)!; return { ...a, debit: fmt(n.gt(0) ? n : 0), credit: fmt(n.lt(0) ? n.neg() : 0) }; });
      const total = (k: 'debit' | 'credit') => fmt(rows.reduce((s, r) => s.plus(r[k]), D(0)));
      if (csv) return csvResponse([['code', 'account', 'debit', 'credit'], ...rows.map((r) => [r.code, r.name_en, r.debit, r.credit]), ['', 'TOTAL', total('debit'), total('credit')]], `trial-balance-${to}.csv`);
      return NextResponse.json({ ...base, rows, debit: total('debit'), credit: total('credit') });
    }

    if (report === 'income' || report === 'balance') {
      const b = await balances(report === 'income' ? from : null, to);
      const section = (type: string) => list.filter((a) => a.type === type && b.has(a.code)).map((a) => ({ ...a, amount: fmt(DEBIT_SIDE.includes(type) ? b.get(a.code)! : b.get(a.code)!.neg()) }));
      const sum = (rows: { amount: string }[]) => rows.reduce((s, r) => s.plus(r.amount), D(0));
      const revenue = section('REVENUE'), expenses = section('EXPENSE');
      const profit = sum(revenue).minus(sum(expenses));
      if (report === 'income') return NextResponse.json({ ...base, sections: { REVENUE: revenue, EXPENSE: expenses }, profit: fmt(profit) });
      const assets = section('ASSET'), liabilities = section('LIABILITY'), equity = section('EQUITY');
      return NextResponse.json({ ...base, sections: { ASSET: assets, LIABILITY: liabilities, EQUITY: equity }, profit: fmt(profit), assets: fmt(sum(assets)), claims: fmt(sum(liabilities).plus(sum(equity)).plus(profit)) });
    }

    // journal (all accounts) or ledger (one account, with a running balance)
    const account = report === 'ledger' ? u.get('account') || '1000' : null;
    const limit = csv ? 100_000 : 1000;
    const lines = await prisma.$queryRaw<{ id: string; number: number; date: string; memo: string; source: string; by: string; reversed: boolean; account: string; debit: Dec; credit: Dec; party: string | null }[]>(Prisma.sql`
      SELECT e.id::text AS id, e.number, to_char(e.entry_date, 'YYYY-MM-DD') AS date, e.memo, e.source, e.created_by AS by,
             EXISTS (SELECT 1 FROM journal_entries x WHERE x.reverses_id = e.id) AS reversed,
             l.account_code AS account, l.debit, l.credit, COALESCE(c.name, r.name) AS party
      FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      LEFT JOIN companies c ON c.id = l.company_id LEFT JOIN restaurants r ON r.id = l.restaurant_id
      WHERE e.entry_date BETWEEN ${day(from)} AND ${day(to)} ${account ? Prisma.sql`AND l.account_code = ${account}` : Prisma.empty}
      ORDER BY e.entry_date, e.number, l.id
      LIMIT ${limit}`);
    let opening = D(0);
    const sign = account && !DEBIT_SIDE.includes(list.find((a) => a.code === account)?.type ?? 'ASSET') ? -1 : 1;
    if (account) {
      const [o] = await prisma.$queryRaw<{ net: Dec }[]>(Prisma.sql`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS net FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = ${account} AND e.entry_date < ${day(from)}`);
      opening = D(o.net).times(sign);
    }
    let run = opening;
    const rows = lines.map((l) => { run = run.plus(D(l.debit).minus(l.credit).times(sign)); return { ...l, debit: fmt(l.debit), credit: fmt(l.credit), balance: account ? fmt(run) : undefined }; });
    if (csv) return csvResponse(
      [['entry', 'date', 'account', 'description', 'party', 'debit', 'credit', ...(account ? ['balance'] : []), 'source', 'by'],
        ...rows.map((r) => [r.number, r.date, r.account, r.memo, r.party ?? '', r.debit, r.credit, ...(account ? [r.balance] : []), r.source, r.by])],
      `${account ? `ledger-${account}` : 'journal'}-${from}_${to}.csv`);
    return NextResponse.json({ ...base, rows, opening: fmt(opening), closing: fmt(run), truncated: lines.length === limit });
  } catch (e) { return fail(e); }
}

/** Manual entries (bank charges, capital, VAT paid...), reversals, new accounts and closing a period. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    if (b.action === 'entry') {
      const memo = String(b.memo ?? '').trim().slice(0, 200);
      if (!memo) throw new Error('Describe the entry');
      if (!isDate(b.date) || b.date > riyadhDate()) throw new Error('Choose a date that is not in the future');
      if (!Array.isArray(b.lines) || b.lines.length < 2 || b.lines.length > 40) throw new Error('An entry needs 2 to 40 lines');
      const list = await accounts();
      let debit = D(0), credit = D(0);
      const lines = b.lines.map((l: { account?: string; debit?: string; credit?: string }) => {
        const a = list.find((x) => x.code === l.account);
        if (!a) throw new Error('Choose an account on every line');
        if (a.control) throw new Error(`${a.code} ${a.name_en} is kept by the system. Use invoices, payouts or charges instead.`);
        const d = D(l.debit || 0), c = D(l.credit || 0);
        if (d.lt(0) || c.lt(0) || d.gt(0) === c.gt(0) || d.decimalPlaces() > 2 || c.decimalPlaces() > 2) throw new Error('Each line needs either a debit or a credit');
        debit = debit.plus(d); credit = credit.plus(c);
        return { a: a.code, d: d.toFixed(2), c: c.toFixed(2) };
      });
      if (!debit.eq(credit)) throw new Error(`Not balanced: debit ${fmt(debit)}, credit ${fmt(credit)}`);
      await prisma.$executeRaw`SELECT post_journal(${b.date}::date, ${memo}, 'MANUAL', gen_random_uuid()::text, ${g.s.name}, ${JSON.stringify(lines)}::jsonb)`;
      await audit(g.s, 'journal.entry', memo, { date: b.date, amount: fmt(debit) });
    } else if (b.action === 'reverse') {
      const [e] = await prisma.$queryRaw<{ id: string; number: number; source: string; reversed: boolean }[]>`
        SELECT id::text AS id, number, source, EXISTS (SELECT 1 FROM journal_entries x WHERE x.reverses_id = e.id) AS reversed
        FROM journal_entries e WHERE id::text = ${String(b.id)}`;
      if (!e) throw new Error('Entry not found');
      if (e.source !== 'MANUAL') throw new Error('Only manual entries are reversed here. Undo the invoice, payout or charge instead.');
      if (e.reversed) throw new Error('This entry was already reversed');
      await prisma.$executeRaw`SELECT reverse_journal(${e.id}::uuid, ${riyadhDate()}::date, ${`Reversal of entry ${e.number}`}, 'MANUAL_REVERSAL', ${g.s.name})`;
      await audit(g.s, 'journal.reverse', `Entry ${e.number}`);
    } else if (b.action === 'account') {
      const code = String(b.code ?? '').trim(), name = String(b.name ?? '').trim().slice(0, 80);
      if (!/^\d{4}$/.test(code) || !name || !['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].includes(b.type)) throw new Error('Give a 4-digit code, a name and a type');
      const added = await prisma.$executeRaw`INSERT INTO accounts (code, name_en, name_ar, type) VALUES (${code}, ${name}, ${name}, ${b.type}) ON CONFLICT (code) DO NOTHING`;
      if (!added) throw new Error('That code is already used');
      await audit(g.s, 'journal.account', `${code} ${name}`);
    } else if (b.action === 'lock') {
      if (g.s.role !== 'ADMIN') throw new Error('Only an administrator can close or reopen a period');
      const date = b.date ? String(b.date) : null;
      if (date && (!isDate(date) || date >= riyadhDate())) throw new Error('A period can be closed up to yesterday at the latest');
      await prisma.$executeRaw`UPDATE books_state SET lock_date = ${date}::date WHERE id = 1`;
      await audit(g.s, 'journal.close_period', date ?? 'reopened');
    } else throw new Error('Unknown action');
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
