import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
import { statementLines, sumLines } from '@/lib/statements';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const status = u.get('status'), companyId = u.get('companyId');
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
    const { from, to, start, end } = parseRange(b.from, b.to);
    if (start > end) throw new Error('The start date is after the end date');
    const vat = Number(b.vatPercent ?? 0);
    if (!(vat >= 0 && vat <= 100)) throw new Error('VAT must be between 0 and 100');
    const company = await prisma.company.findUnique({ where: { id: String(b.companyId) } });
    if (!company) throw new Error('Select a company');
    const overlap = await prisma.invoice.findFirst({ where: { companyId: company.id, status: { not: 'VOID' }, periodFrom: { lte: new Date(to) }, periodTo: { gte: new Date(from) } } });
    if (overlap) throw new Error(`This period overlaps invoice INV-${String(overlap.number).padStart(5, '0')}. Void it first or choose other dates.`);
    const lines = await statementLines('company', company.id, start, end);
    const subtotal = sumLines(lines);
    if (!subtotal.gt(0)) throw new Error('Nothing to invoice in this period');
    const vatAmount = subtotal.times(vat).div(100).toDecimalPlaces(2);
    const inv = await prisma.invoice.create({
      data: {
        companyId: company.id, periodFrom: new Date(from), periodTo: new Date(to), subtotal, vatPercent: D(vat), vatAmount, total: subtotal.plus(vatAmount),
        lines: lines.map((l) => ({ at: l.at.toISOString(), guest: l.guest, room: l.room, restaurant: l.restaurant, kind: l.kind, amount: l.amount })),
        note: b.note ? String(b.note).slice(0, 300) : null, issuedBy: g.s.name
      }
    });
    await audit(g.s, 'invoice.create', `INV-${String(inv.number).padStart(5, '0')} · ${company.name}`, { total: fmt(inv.total), from, to });
    return NextResponse.json({ id: inv.id, number: inv.number });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const inv = await prisma.invoice.findUnique({ where: { id: String(b.id) }, include: { company: true } });
    if (!inv) throw new Error('Invoice not found');
    const label = `INV-${String(inv.number).padStart(5, '0')} · ${inv.company.name}`;
    if (b.action === 'PAY') {
      if (inv.status !== 'ISSUED') throw new Error('Only an issued invoice can be marked as paid');
      await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'PAID', paidAt: new Date(), paymentRef: b.ref ? String(b.ref).slice(0, 120) : null } });
      await audit(g.s, 'invoice.paid', label, { ref: b.ref ?? null });
    } else if (b.action === 'VOID') {
      if (inv.status !== 'ISSUED') throw new Error('Only an unpaid invoice can be voided');
      if (!String(b.reason ?? '').trim()) throw new Error('Give a reason');
      await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'VOID', voidedAt: new Date(), voidReason: String(b.reason).slice(0, 200) } });
      await audit(g.s, 'invoice.void', label, { reason: b.reason });
    } else throw new Error('Unknown action');
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });
  }
}
