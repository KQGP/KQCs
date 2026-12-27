import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { syncWallets } from '@/lib/wallet-sync';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // Expire both ACTIVE and paused (non-cancelled SUSPENDED) cards past expires_at atomically in one transaction.
  const done = await prisma.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<{ id: string }[]>`
      WITH due AS (
        SELECT id, current_balance
        FROM guest_wallets
        WHERE expires_at <= NOW()
          AND status IN ('ACTIVE', 'SUSPENDED')
          AND COALESCE(stop_reason, '') <> 'CANCELLED'
        FOR UPDATE SKIP LOCKED
      ),
      upd AS (
        UPDATE guest_wallets w
        SET status = 'EXPIRED', current_balance = 0, updated_at = NOW()
        FROM due
        WHERE w.id = due.id
        RETURNING w.id
      ),
      tx_ins AS (
        INSERT INTO transactions (idempotency_key, wallet_id, type, amount, balance_after, status, actor)
        SELECT 'expiry:' || due.id::text, due.id, 'EXPIRY_VOID'::"TxType", due.current_balance, 0, 'APPROVED'::"TxStatus", 'system'
        FROM due
        WHERE due.current_balance > 0
        ON CONFLICT (idempotency_key) DO NOTHING
      )
      SELECT id::text AS id FROM upd
    `;
    return expired.map((r) => r.id);
  }, { maxWait: 10_000, timeout: 30_000 });

  // Unpaid terminal links older than a day are of no further use.
  await prisma.paymentRequest.deleteMany({ where: { status: { not: 'PAID' }, createdAt: { lt: new Date(Date.now() - 86400_000) } } });

  syncWallets(done);
  return NextResponse.json({ expired: done.length });
}
