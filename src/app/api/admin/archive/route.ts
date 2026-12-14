import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { D, fmt } from '@/lib/money';

type Reason = { code: 'CARD_BALANCE' | 'UNPAID_INVOICES' | 'UNINVOICED' | 'OWED'; value: string };

/** Is everything with this company / merchant settled, so it can be put away safely? */
async function settledCheck(kind: 'company' | 'merchant', id: string): Promise<{ name: string; reasons: Reason[] }> {
  const reasons: Reason[] = [];
  if (kind === 'merchant') {
    const m = await prisma.restaurant.findUnique({ where: { id } });
    if (!m) throw new Error('Merchant not found');
    if (D(m.payableBalance).abs().gt('0.004')) reasons.push({ code: 'OWED', value: fmt(m.payableBalance) });
    return { name: m.name, reasons };
  }
  const c = await prisma.company.findUnique({ where: { id } });
  if (!c) throw new Error('Company not found');
  const [bal, unpaid, net, invoiced] = await Promise.all([
    prisma.guestWallet.aggregate({ where: { companyId: id }, _sum: { currentBalance: true } }),
    prisma.invoice.count({ where: { companyId: id, status: 'ISSUED' } }),
    prisma.$queryRaw<{ net: Prisma.Decimal }[]>(Prisma.sql`
      SELECT COALESCE(SUM(CASE WHEN t.type = 'REVERSAL' THEN -t.amount ELSE t.amount END), 0) AS net
      FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id
      WHERE w.company_id = ${id}::uuid AND t.status = 'APPROVED' AND t.type IN ('REDEMPTION', 'REVERSAL')`),
    prisma.invoice.aggregate({ where: { companyId: id, status: { not: 'VOID' } }, _sum: { subtotal: true } })
  ]);
  if (D(bal._sum.currentBalance ?? 0).gt('0.004')) reasons.push({ code: 'CARD_BALANCE', value: fmt(bal._sum.currentBalance ?? 0) });
  if (unpaid > 0) reasons.push({ code: 'UNPAID_INVOICES', value: String(unpaid) });
  const uninvoiced = D(net[0]?.net ?? 0).minus(invoiced._sum.subtotal ?? 0);
  if (uninvoiced.abs().gt('0.004')) reasons.push({ code: 'UNINVOICED', value: fmt(uninvoiced) });
  return { name: c.name, reasons };
}

/**
 * OWNER ONLY. Archiving hides a company/merchant for good while keeping every transaction, invoice and
 * payout (accounting must keep them). It is only allowed once everything is settled.
 */
export async function POST(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  if (g.s.uid !== 'owner') return NextResponse.json({ error: 'Only the owner can archive or restore.' }, { status: 403 });
  try {
    const { kind, id, action } = await req.json();
    if (kind !== 'company' && kind !== 'merchant') throw new Error('Unknown type');
    const key = String(id);

    if (action === 'check') {
      const r = await settledCheck(kind, key);
      return NextResponse.json({ settled: r.reasons.length === 0, reasons: r.reasons });
    }
    if (action === 'archive') {
      const r = await settledCheck(kind, key);
      if (r.reasons.length) return NextResponse.json({ error: 'Not settled yet', settled: false, reasons: r.reasons }, { status: 409 });
      if (kind === 'merchant') await prisma.restaurant.update({ where: { id: key }, data: { archivedAt: new Date(), active: false, sessionVersion: { increment: 1 } } });
      else await prisma.company.update({ where: { id: key }, data: { archivedAt: new Date(), active: false } });
      await audit(g.s, `${kind === 'merchant' ? 'merchant' : 'company'}.archive`, r.name);
      return NextResponse.json({ ok: true });
    }
    if (action === 'restore') {
      const row = kind === 'merchant' ? await prisma.restaurant.findUnique({ where: { id: key } }) : await prisma.company.findUnique({ where: { id: key } });
      if (!row) throw new Error('Not found');
      if (kind === 'merchant') await prisma.restaurant.update({ where: { id: key }, data: { archivedAt: null } });
      else await prisma.company.update({ where: { id: key }, data: { archivedAt: null } });
      await audit(g.s, `${kind === 'merchant' ? 'merchant' : 'company'}.restore`, row.name);
      return NextResponse.json({ ok: true });
    }
    throw new Error('Unknown action');
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });
  }
}
