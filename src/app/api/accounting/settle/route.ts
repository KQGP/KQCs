import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { D, fmt, isMoney } from '@/lib/money';
import { audit, guard, invalidateCashierCache } from '@/lib/auth';
import { publicError } from '@/lib/errors';

/** Record a payout to a restaurant: reduces the amount the hotel owes it. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const { restaurantId, amount, note } = await req.json();
    if (!isMoney(amount)) throw new Error('Enter a valid amount');
    const amt = D(amount);
    if (!amt.gt(0) || amt.decimalPlaces() > 2) throw new Error('Enter a valid amount');
    const out = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ payable_balance: any; name: string }[]>`SELECT payable_balance, name FROM restaurants WHERE id = ${String(restaurantId)}::uuid FOR UPDATE`;
      if (!rows[0]) throw new Error('Partner not found');
      const bal = D(rows[0].payable_balance);
      if (amt.gt(bal)) throw new Error(`That is more than the balance owed (${fmt(bal)} SAR)`);
      await tx.restaurant.update({ where: { id: String(restaurantId) }, data: { payableBalance: { decrement: amt } } });
      const st = await tx.settlement.create({ data: { restaurantId: String(restaurantId), amount: amt, note: note ? String(note).slice(0, 200) : null, createdBy: g.s.name } });
      return { left: bal.minus(amt), name: rows[0].name, id: st.id, number: st.number };
    }, { maxWait: 10_000, timeout: 20_000 });
    invalidateCashierCache(String(restaurantId));
    await audit(g.s, 'settlement.create', out.name, { number: out.number, amount: amt.toFixed(2), note: note ? String(note).slice(0, 200) : null });
    return NextResponse.json({ payable: fmt(out.left), id: out.id, number: out.number });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
