import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { parseRange, riyadhDate } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
import { unbilledItems } from '@/lib/statements';
export const dynamic = 'force-dynamic';

const TX = { maxWait: 10_000, timeout: 30_000 };
const invLabel = (n: number) => `INV-${String(n).padStart(5, '0')}`;

/** Only finished days can be billed, so nothing bought later the same day is left behind. */
function billingDay(to: unknown) {
  const s = String(to ?? '');
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || isNaN(Date.parse(s))) throw new Error('Choose the date to bill up to');
  if (s >= riyadhDate()) throw new Error('Bill up to yesterday or earlier: today is not finished yet');
  return parseRange(s, s);
}

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const status = u.get('status'), companyId = u.get('companyId');
  if (u.get('preview') === '1') {
    try {
      const items = await unbilledItems(String(companyId), billingDay(u.get('to')).end);
      return NextResponse.json({ total: fmt(items.total), purchases: items.lines.filter((l) => l.kind === 'Purchase').length, lines: items.lines.length });
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 400 }); }
  }
  const rows = await prisma.invoice.findMany({
    where: { ...(status === 'ISSUED' || status === 'PAID' || status === 'VOID' ? { status } : {}), ...(companyId ? { companyId } : {}) },
    select: {
      id: true, number: true, periodFrom: true, periodTo: true, subtotal: true, vatPercent: true, vatAmount: true, total: true, status: true, createdAt: true, paidAt: true,
      company: { select: { name: true } }
    },
    orderBy: { number: 'desc' }, take: 300
  });
  return NextResponse.json(rows.map((i) => ({
    id: i.id, number: i.number, company: i.company.name, from: i.periodFrom.toISOString().slice(0, 10), to: i.periodTo.toISOString().slice(0, 10),
    subtotal: fmt(i.subtotal), vatPercent: fmt(i.vatPercent), vatAmount: fmt(i.vatAmount), total: fmt(i.total), status: i.status, createdAt: i.createdAt, paidAt: i.paidAt
  })));
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const { to, end } = billingDay(b.to);
    const vat = Number(b.vatPercent ?? 0);
    if (!(vat >= 0 && vat <= 100)) throw new Error('VAT must be between 0 and 100');
    const company = await prisma.company.findUnique({ where: { id: String(b.companyId) } });
    if (!company) throw new Error('Select a company');
    const inv = await prisma.$transaction(async (tx) => {
      // One invoice at a time: numbers stay consecutive and two people cannot bill the same purchases.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kqcs.invoice'))`;
      const items = await unbilledItems(company.id, end, tx);
      if (!items.total.gt(0)) throw new Error('Nothing to invoice up to that date');
      const vatAmount = items.total.times(vat).div(100).toDecimalPlaces(2);
      const last = await tx.invoice.aggregate({ _max: { number: true } });
      const first = riyadhDate(items.lines[0].at);
      const created = await tx.invoice.create({
        data: {
          number: (last._max.number ?? 0) + 1,
          companyId: company.id, periodFrom: new Date(first), periodTo: new Date(to), subtotal: items.total, vatPercent: D(vat), vatAmount, total: items.total.plus(vatAmount),
          lines: items.lines.map((l) => ({ at: l.at.toISOString(), guest: l.guest, room: l.room, restaurant: l.restaurant, kind: l.kind, amount: l.amount })),
          note: b.note ? String(b.note).slice(0, 300) : null, issuedBy: g.s.name
        }
      });
      await tx.billedTransaction.createMany({ data: items.ids.map((id) => ({ transactionId: id, invoiceId: created.id })) });
      return created;
    }, TX);
    await audit(g.s, 'invoice.create', `${invLabel(inv.number)} · ${company.name}`, { total: fmt(inv.total), to });
    return NextResponse.json({ id: inv.id, number: inv.number });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const inv = await prisma.invoice.findUnique({ where: { id: String(b.id) }, include: { company: true } });
    if (!inv) throw new Error('Invoice not found');
    const label = `${invLabel(inv.number)} · ${inv.company.name}`;
    const reason = String(b.reason ?? '').trim().slice(0, 200);
    // Each change names the status it expects, so two people acting at once cannot both succeed.
    const change = async (from: 'ISSUED' | 'PAID', data: Prisma.InvoiceUpdateManyMutationInput, wrong: string, release = false) => {
      await prisma.$transaction(async (tx) => {
        const r = await tx.invoice.updateMany({ where: { id: inv.id, status: from }, data });
        if (!r.count) throw new Error(wrong);
        if (release) await tx.billedTransaction.deleteMany({ where: { invoiceId: inv.id } });
      }, TX);
    };
    if (b.action === 'PAY') {
      await change('ISSUED', { status: 'PAID', paidAt: new Date(), paymentRef: b.ref ? String(b.ref).slice(0, 120) : null }, 'Only an issued invoice can be marked as paid');
      await audit(g.s, 'invoice.paid', label, { ref: b.ref ?? null });
    } else if (b.action === 'UNPAY') {
      if (!reason) throw new Error('Give a reason');
      await change('PAID', { status: 'ISSUED', paidAt: null, paymentRef: null }, 'Only a paid invoice can be marked as unpaid');
      await audit(g.s, 'invoice.unpaid', label, { reason });
    } else if (b.action === 'VOID') {
      if (!reason) throw new Error('Give a reason');
      await change('ISSUED', { status: 'VOID', voidedAt: new Date(), voidReason: reason }, 'Only an unpaid invoice can be voided', true);
      await audit(g.s, 'invoice.void', label, { reason });
    } else throw new Error('Unknown action');
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 400 });
  }
}
