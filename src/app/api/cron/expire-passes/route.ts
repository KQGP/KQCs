import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { D } from '@/lib/money';
import { syncWallets } from '@/lib/wallet-sync';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const due = await prisma.guestWallet.findMany({ where: { status: 'ACTIVE', expiresAt: { lte: new Date() } }, select: { id: true } });
  let expired = 0;
  const done: string[] = [];
  for (const { id } of due) {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ current_balance: any; status: string; expires_at: Date }[]>`SELECT current_balance, status::text AS status, expires_at FROM guest_wallets WHERE id = ${id}::uuid FOR UPDATE`;
      const w = rows[0];
      if (!w || w.status !== 'ACTIVE' || w.expires_at.getTime() > Date.now()) return;
      const bal = D(w.current_balance);
      await tx.guestWallet.update({ where: { id }, data: { status: 'EXPIRED', currentBalance: 0, updatedAt: new Date() } });
      if (bal.gt(0)) await tx.transaction.create({ data: { idempotencyKey: `expiry:${id}`, walletId: id, type: 'EXPIRY_VOID', amount: bal, balanceAfter: 0, status: 'APPROVED', actor: 'system' } });
      expired++; done.push(id);
    });
  }
  syncWallets(done);
  return NextResponse.json({ expired });
}
