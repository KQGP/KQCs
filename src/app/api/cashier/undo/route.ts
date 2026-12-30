import { NextResponse } from 'next/server';
import { audit, cashierGuard } from '@/lib/auth';
import { reverseTransaction } from '@/lib/ledger';
import { publicError } from '@/lib/errors';

export async function POST(req: Request) {
  const g = await cashierGuard(); if (g.res) return g.res;
  try {
    const { txId } = await req.json();
    const r = await reverseTransaction({ txId: String(txId), cashier: g.r.actor, actor: `${g.r.actor} (cashier)`, restaurantId: g.r.id, windowMinutes: 10 });
    await audit({ name: `${g.r.actor} (cashier)`, role: 'CASHIER' }, 'tx.reverse', String(txId), { creditRestored: r.restored });
    return NextResponse.json(r);
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
