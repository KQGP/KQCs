import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/db';
import { D, isMoney } from '@/lib/money';
import { audit, guard } from '@/lib/auth';
import { assertCreditRoom, replaceQr } from '@/lib/ledger';
import { appUrl } from '@/lib/brand';
import { publicError } from '@/lib/errors';
import { cardLabel } from '@/lib/card-no';

type Row = { current_balance: any; status: string; expires_at: Date; stop_reason: string | null; guest_name: string; room_or_ref: string; card_no: number };

export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  // Cancelling voids the balance for good, so it needs an administrator. Staff can still Stop a coupon.
  if (g.s.role !== 'ADMIN' && ['CANCEL', 'REVOKE'].includes((await req.clone().json().catch(() => ({})))?.action)) return NextResponse.json({ error: 'Only an administrator can cancel a coupon. Use Stop instead.' }, { status: 403 });
  try {
    const { id, action: rawAction, amount } = await req.json();
    const action = rawAction === 'REVOKE' ? 'CANCEL' : rawAction;
    if (action === 'REPLACE_QR') {
      const token = await replaceQr(String(id));
      const w = await prisma.guestWallet.findUnique({ where: { id: String(id) } });
      await audit(g.s, 'pass.replace_qr', `${w?.guestName} (${w?.roomOrRef})`);
      return NextResponse.json({ ok: true, url: `${appUrl()}/pass/${token}` });
    }

    // Do all database work inside the transaction with `tx` only, and write the audit entry AFTER it
    // (using the global client inside a transaction needs a second connection and times out on the pooler).
    const result = await prisma.$transaction(async (tx) => {
      // Company first, then coupon: the same lock order as disabling a company, so they cannot deadlock.
      if (action === 'TOPUP') {
        if (!isMoney(amount)) throw new Error('Enter a valid amount');
        const amt = D(amount);
        if (!amt.gt(0) || amt.decimalPlaces() > 2) throw new Error('Enter a valid amount');
        const owner = await tx.guestWallet.findUnique({ where: { id: String(id) }, select: { companyId: true } });
        if (!owner) throw new Error('Coupon not found');
        await assertCreditRoom(tx, owner.companyId, amt);
      }
      // Extending an expired card makes its balance spendable again, so it must fit in the credit limit.
      if (action === 'EXTEND') {
        const old = await tx.guestWallet.findUnique({ where: { id: String(id) }, select: { companyId: true, currentBalance: true, expiresAt: true } });
        if (old && old.expiresAt.getTime() <= Date.now() && D(old.currentBalance).gt(0)) await assertCreditRoom(tx, old.companyId, D(old.currentBalance));
      }
      const rows = await tx.$queryRaw<Row[]>`SELECT current_balance, status::text AS status, expires_at, stop_reason, guest_name, room_or_ref, card_no FROM guest_wallets WHERE id = ${String(id)}::uuid FOR UPDATE`;
      const w = rows[0];
      if (!w) throw new Error('Coupon not found');
      const bal = D(w.current_balance);
      const label = `${w.guest_name} · ${cardLabel(w.card_no)} (${w.room_or_ref})`;
      const now = new Date();
      if (action === 'TOPUP') {
        const amt = D(amount);
        if (!amt.gt(0) || amt.decimalPlaces() > 2) throw new Error('Enter a valid amount');
        if (w.status !== 'ACTIVE' || w.expires_at.getTime() <= now.getTime()) throw new Error('Only an active coupon can be topped up');
        const after = bal.plus(amt);
        await tx.guestWallet.update({ where: { id }, data: { currentBalance: after, updatedAt: now } });
        await tx.transaction.create({ data: { idempotencyKey: `topup:${crypto.randomUUID()}`, walletId: id, type: 'ISSUANCE', amount: amt, balanceAfter: after, status: 'APPROVED', actor: g.s.name } });
        return { act: 'pass.topup', label, details: { amount: amt.toFixed(2) } };
      }
      if (action === 'EXTEND') {
        const days = Number(amount);
        if (!(days > 0 && days <= 365)) throw new Error('Enter between 1 and 365 days');
        if (w.status === 'EXPIRED' || w.stop_reason === 'CANCELLED') throw new Error('This coupon can no longer be extended');
        const base = Math.max(w.expires_at.getTime(), now.getTime());
        await tx.guestWallet.update({ where: { id }, data: { expiresAt: new Date(base + days * 86400_000), updatedAt: now } });
        return { act: 'pass.extend', label, details: { days } };
      }
      if (action === 'STOP') {
        if (w.status !== 'ACTIVE') throw new Error('Only an active coupon can be stopped');
        await tx.guestWallet.update({ where: { id }, data: { status: 'SUSPENDED', stopReason: 'MANUAL', updatedAt: now } });
        return { act: 'pass.stop', label, details: { balanceKept: bal.toFixed(2) } };
      }
      if (action === 'RESUME') {
        if (w.status !== 'SUSPENDED' || w.stop_reason === 'CANCELLED') throw new Error('Only a stopped coupon can be resumed');
        if (w.expires_at.getTime() <= now.getTime()) throw new Error('This coupon has expired. Extend it first.');
        await tx.guestWallet.update({ where: { id }, data: { status: 'ACTIVE', stopReason: null, updatedAt: now } });
        return { act: 'pass.resume', label, details: undefined };
      }
      if (action === 'CANCEL') {
        if (w.stop_reason === 'CANCELLED' || w.status === 'EXPIRED') throw new Error('This coupon is already closed');
        await tx.guestWallet.update({ where: { id }, data: { currentBalance: 0, status: 'SUSPENDED', stopReason: 'CANCELLED', updatedAt: now } });
        if (bal.gt(0)) await tx.transaction.create({ data: { idempotencyKey: `cancel:${crypto.randomUUID()}`, walletId: id, type: 'EXPIRY_VOID', amount: bal, balanceAfter: 0, status: 'APPROVED', actor: g.s.name } });
        return { act: 'pass.cancel', label, details: { voided: bal.toFixed(2) } };
      }
      throw new Error('Unknown action');
    }, { maxWait: 10_000, timeout: 20_000 });

    await audit(g.s, result.act, result.label, result.details);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
