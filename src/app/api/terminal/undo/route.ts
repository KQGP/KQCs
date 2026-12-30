import { NextResponse } from 'next/server';
import { audit, terminalGuard } from '@/lib/auth';
import { reverseTransaction } from '@/lib/ledger';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const g = await terminalGuard(req); if (g.res) return g.res;
  try {
    const { txId } = await req.json();
    const actor = `${g.r.actor} (terminal)`;
    const r = await reverseTransaction({ txId: String(txId), cashier: g.r.actor, actor, restaurantId: g.r.id, windowMinutes: 10 });
    await audit({ name: actor, role: 'CASHIER' }, 'tx.reverse', String(txId), { creditRestored: r.restored });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
