import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { dueUpTo, isKind, isUuid, registerPayment } from '@/lib/accounts';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';
const fail = (e: unknown) => NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 400 });

/** What is due up to a date, to fill in the payment form. */
export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const kind = u.get('kind'), id = u.get('id') ?? '', upTo = u.get('upTo') ?? '';
  if (!isKind(kind) || !isUuid(id) || !/^\d{4}-\d\d-\d\d$/.test(upTo) || isNaN(Date.parse(upTo))) return fail(new Error('Choose an account and a date'));
  return NextResponse.json({ due: fmt(await dueUpTo(kind, id, upTo)) });
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    if (!isKind(b.kind)) throw new Error('Account not found');
    const p = { kind: b.kind, id: String(b.id), amount: String(b.amount), upTo: String(b.upTo), reference: String(b.reference ?? '').trim().slice(0, 120), actor: g.s.name };
    const out = await registerPayment(p);
    await audit(g.s, 'payment.register', out.name, { amount: fmt(p.amount), upTo: p.upTo, reference: p.reference || null });
    return NextResponse.json(out);
  } catch (e) { return fail(e); }
}

/** Void a payment registered by mistake: the amount is owed again. The record stays. */
export async function DELETE(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const id = String(b.id), reason = String(b.reason ?? '').trim().slice(0, 200);
    if (!reason) throw new Error('Give a reason');
    const done = isUuid(id) ? await prisma.payment.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedBy: g.s.name, voidReason: reason } }) : { count: 0 };
    if (!done.count) throw new Error('Payment not found or already voided');
    const p = await prisma.payment.findUniqueOrThrow({ where: { id }, include: { company: true, restaurant: true } });
    await audit(g.s, 'payment.void', (p.company ?? p.restaurant)?.name, { amount: fmt(p.amount), reason });
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
