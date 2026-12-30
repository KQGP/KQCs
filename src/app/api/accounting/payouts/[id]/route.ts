import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard, invalidateCashierCache } from '@/lib/auth';
import { fmt } from '@/lib/money';
import { orgIssuer } from '@/lib/brand';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

export async function GET(_: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const s = await prisma.settlement.findUnique({
      where: { id: params.id },
      select: {
        number: true, createdAt: true, amount: true, note: true, createdBy: true, voidedAt: true, voidReason: true,
        restaurant: { select: { name: true, code: true } }
      }
    });
    if (!s) return NextResponse.json({ error: 'not found' }, { status: 404 });
    return NextResponse.json({
      issuer: orgIssuer(),
      number: s.number, at: s.createdAt, amount: fmt(s.amount), note: s.note, by: s.createdBy, voidedAt: s.voidedAt, voidReason: s.voidReason, restaurant: { name: s.restaurant.name, code: s.restaurant.code }
    });
  } catch { return NextResponse.json({ error: 'not found' }, { status: 404 }); }
}

/** Void a payout recorded by mistake: the amount is owed again and the journal entry is reversed. */
export async function DELETE(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const reason = String((await req.json().catch(() => ({}))).reason ?? '').trim().slice(0, 200);
    if (!reason) throw new Error('Give a reason');
    const s = await prisma.$transaction(async (tx) => {
      const r = await tx.settlement.updateMany({ where: { id: params.id, voidedAt: null }, data: { voidedAt: new Date(), voidedBy: g.s.name, voidReason: reason } });
      if (!r.count) throw new Error('Payout not found or already voided');
      const row = await tx.settlement.findUniqueOrThrow({ where: { id: params.id } });
      await tx.restaurant.update({ where: { id: row.restaurantId }, data: { payableBalance: { increment: row.amount } } });
      return row;
    }, { maxWait: 10_000, timeout: 20_000 });
    invalidateCashierCache(s.restaurantId);
    await audit(g.s, 'settlement.void', `PAY-${String(s.number).padStart(5, '0')}`, { amount: fmt(s.amount), reason });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
