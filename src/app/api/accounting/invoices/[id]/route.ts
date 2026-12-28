import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { fmt } from '@/lib/money';
import { orgIssuer } from '@/lib/brand';
export const dynamic = 'force-dynamic';

export async function GET(_: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const i = await prisma.invoice.findUnique({
      where: { id: params.id },
      select: {
        id: true, number: true, periodFrom: true, periodTo: true, subtotal: true, vatPercent: true, vatAmount: true, total: true,
        status: true, lines: true, note: true, issuedBy: true, createdAt: true, paidAt: true, paymentRef: true, voidedAt: true, voidReason: true,
        company: { select: { name: true, contactEmail: true } }
      }
    });
    if (!i) return NextResponse.json({ error: 'not found' }, { status: 404 });
    return NextResponse.json({
      issuer: orgIssuer(),
      number: i.number, company: { name: i.company.name, email: i.company.contactEmail }, from: i.periodFrom.toISOString().slice(0, 10), to: i.periodTo.toISOString().slice(0, 10),
      subtotal: fmt(i.subtotal), vatPercent: fmt(i.vatPercent), vatAmount: fmt(i.vatAmount), total: fmt(i.total), status: i.status, lines: i.lines, note: i.note,
      issuedBy: i.issuedBy, createdAt: i.createdAt, paidAt: i.paidAt, paymentRef: i.paymentRef, voidedAt: i.voidedAt, voidReason: i.voidReason, id: i.id
    });
  } catch { return NextResponse.json({ error: 'not found' }, { status: 404 }); }
}
