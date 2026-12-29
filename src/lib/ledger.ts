import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import { prisma } from './db';
import { D, fmt } from './money';
import { signPassToken, verifyPassToken } from './tokens';
import { invalidateCashierCache } from './auth';
import { syncWallets } from './wallet-sync';
import { readScanCode } from './scancode';

const TX = { maxWait: 10_000, timeout: 20_000 }; // roomy limits: the pooler adds latency to every statement

export type RedeemResult = {
  status: 'APPROVED' | 'DECLINED'; amount: string; balanceAfter: string | null;
  guestName?: string; reason?: string; replay?: boolean; txId?: string; walletId?: string;
};

type LockedRow = { id: string; guest_name: string; current_balance: Prisma.Decimal; status: string; expires_at: Date; qr_version: number; stop_reason: string | null };

/** The cashier may scan the pass code itself OR the guest-link QR (https://…/pass/<token>). Accept both. */
function extractToken(raw: string): string {
  const s = String(raw ?? '').trim();
  const m = s.match(/\/pass\/([^/?#\s]+)/);
  return m ? decodeURIComponent(m[1]) : s;
}

export async function redeem(p: { token: string; amount: string; idempotencyKey: string; restaurantId: string; actor: string }): Promise<RedeemResult> {
  const token = extractToken(p.token);
  const amt = (() => { try { return D(p.amount); } catch { return D(0); } })();
  if (!amt.gt(0) || amt.decimalPlaces() > 2) return { status: 'DECLINED', amount: p.amount, balanceAfter: null, reason: 'Invalid amount' };
  const scan = readScanCode(token); // the short code on the customer's card page
  const parsed = scan ? null : await verifyPassToken(token); // a card link, or an older QR
  if (!scan && !parsed) return { status: 'DECLINED', amount: fmt(amt), balanceAfter: null, reason: 'Invalid coupon (bad signature)' };

  const res = await prisma.$transaction(async (tx): Promise<RedeemResult> => {
    // Row lock: concurrent scans of the same pass queue up here.
    const match = scan ? Prisma.sql`id = ${scan.walletId}::uuid` : Prisma.sql`serial_number = ${parsed!.sn}`;
    const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
      SELECT id, guest_name, current_balance, status::text AS status, expires_at, qr_version, stop_reason
      FROM guest_wallets WHERE ${match} FOR UPDATE`);
    const w = rows[0];
    if (!w) return { status: 'DECLINED', amount: fmt(amt), balanceAfter: null, reason: 'Coupon not found' };
    if (scan ? !scan.matches(w.qr_version) : w.qr_version !== parsed!.v) return { status: 'DECLINED', amount: fmt(amt), balanceAfter: null, guestName: w.guest_name, reason: 'This QR code was replaced. Ask the guest for the new one.' };

    // Idempotency check happens AFTER the lock so duplicate concurrent requests see the first one's row.
    const dup = await tx.transaction.findUnique({ where: { idempotencyKey: p.idempotencyKey } });
    if (dup) return { status: dup.status, amount: fmt(dup.amount), balanceAfter: fmt(dup.balanceAfter), guestName: w.guest_name, reason: dup.declineReason ?? undefined, replay: true, txId: dup.status === 'APPROVED' ? dup.id : undefined };

    return applyCharge(tx, w, amt, p.idempotencyKey, p.restaurantId, p.actor);
  }, TX);

  if (res.status === 'APPROVED' && !res.replay && res.walletId) {
    invalidateCashierCache(p.restaurantId);
    syncWallets([res.walletId]); // new balance on the guest's Google Wallet pass
  }
  return res;
}

/** Why this card can't be used right now, or null. Payments and undos follow the same rule. */
function cardBlockReason(w: { status: string; stop_reason: string | null; expires_at: Date }): string | null {
  if (w.status === 'SUSPENDED') return w.stop_reason === 'CANCELLED' ? 'Coupon cancelled' : 'Coupon stopped. Contact the front desk.';
  if (w.status === 'EXPIRED' || w.expires_at.getTime() <= Date.now()) return 'Coupon Expired';
  return null;
}

/** The one place money leaves a card. The caller must already hold the row lock on the wallet. */
async function applyCharge(tx: Prisma.TransactionClient, w: LockedRow, amt: Prisma.Decimal, idempotencyKey: string, restaurantId: string, actor: string | null): Promise<RedeemResult> {
  const bal = D(w.current_balance);
  let reason = cardBlockReason(w);
  if (!reason && bal.lt(amt)) reason = `Insufficient Balance: Only ${fmt(bal)} SAR left`;

  if (reason) {
    await tx.transaction.create({ data: { idempotencyKey, walletId: w.id, restaurantId, type: 'REDEMPTION', amount: amt, balanceAfter: bal, status: 'DECLINED', declineReason: reason, actor } });
    return { status: 'DECLINED', amount: fmt(amt), balanceAfter: fmt(bal), guestName: w.guest_name, reason };
  }

  const after = bal.minus(amt);
  await tx.guestWallet.update({ where: { id: w.id }, data: { currentBalance: after, updatedAt: new Date() } });
  await tx.restaurant.update({ where: { id: restaurantId }, data: { payableBalance: { increment: amt } } });
  const t = await tx.transaction.create({ data: { idempotencyKey, walletId: w.id, restaurantId, type: 'REDEMPTION', amount: amt, balanceAfter: after, status: 'APPROVED', actor } });
  return { status: 'APPROVED', amount: fmt(amt), balanceAfter: fmt(after), guestName: w.guest_name, txId: t.id, walletId: w.id };
}

/**
 * A customer confirms a terminal's payment link with one of the cards saved on their phone.
 * Lock order: payment request, then wallet, then merchant. The request can be paid only once.
 */
export async function payRequest(p: { code: string; walletId: string; deviceId: string }): Promise<RedeemResult> {
  let restaurantId = '';
  const res = await prisma.$transaction(async (tx): Promise<RedeemResult> => {
    const reqs = await tx.$queryRaw<{ id: string; restaurant_id: string; amount: Prisma.Decimal; status: string; expires_at: Date; tx_id: string | null; device_id: string | null; created_by: string | null }[]>`
      SELECT id, restaurant_id, amount, status, expires_at, tx_id, device_id, created_by FROM payment_requests WHERE code = ${p.code} FOR UPDATE`;
    const r = reqs[0];
    const no = (reason: string): RedeemResult => ({ status: 'DECLINED', amount: r ? fmt(r.amount) : '0.00', balanceAfter: null, reason });
    if (!r) return no('This payment link is not valid');
    if (r.status === 'PAID') {
      const done = r.device_id === p.deviceId && r.tx_id ? await tx.transaction.findUnique({ where: { id: r.tx_id } }) : null;
      return done ? { status: 'APPROVED', amount: fmt(done.amount), balanceAfter: fmt(done.balanceAfter), replay: true } : no('This payment was already made');
    }
    if (r.status !== 'PENDING' || r.expires_at.getTime() <= Date.now()) return no('This payment link has expired. Ask the cashier for a new one.');
    const merchant = await tx.restaurant.findUnique({ where: { id: r.restaurant_id }, select: { active: true } });
    if (!merchant?.active) return no('This partner cannot take payments right now');

    const wallets = await tx.$queryRaw<LockedRow[]>`
      SELECT id, guest_name, current_balance, status::text AS status, expires_at, qr_version, stop_reason
      FROM guest_wallets WHERE id = ${p.walletId}::uuid FOR UPDATE`;
    const w = wallets[0];
    const link = await tx.deviceCard.findUnique({ where: { deviceId_walletId: { deviceId: p.deviceId, walletId: p.walletId } } });
    if (!w || !link || link.qrVersion !== w.qr_version) return no('This card is not saved on this phone');

    restaurantId = r.restaurant_id;
    // A declined attempt leaves the request open, so the customer can pick another card.
    const out = await applyCharge(tx, w, D(r.amount), `pr:${r.id}:${crypto.randomUUID()}`, r.restaurant_id, r.created_by);
    if (out.status === 'APPROVED') await tx.paymentRequest.update({ where: { id: r.id }, data: { status: 'PAID', txId: out.txId, deviceId: p.deviceId, paidAt: new Date() } });
    return out;
  }, TX);

  if (res.status === 'APPROVED' && !res.replay && res.walletId) {
    invalidateCashierCache(restaurantId);
    syncWallets([res.walletId]);
  }
  return res;
}

/** Undo a charge by adding a linked REVERSAL entry (the original is never edited). */
// `cashier` is the signed-in person: only whoever made the charge may undo it. `actor` is the name written on the undo.
export async function reverseTransaction(p: { txId: string; cashier: string; actor: string; restaurantId: string; windowMinutes: number }): Promise<{ restored: boolean }> {
  const out = await prisma.$transaction(async (tx) => {
    const orig = await tx.transaction.findUnique({ where: { id: p.txId } });
    if (!orig || orig.type !== 'REDEMPTION' || orig.status !== 'APPROVED' || !orig.restaurantId) throw new Error('Charge not found');
    if (orig.restaurantId !== p.restaurantId) throw new Error('Charge not found');
    if (orig.actor !== p.cashier) throw new Error('Only the cashier who made this payment can undo it');
    if (Date.now() - orig.createdAt.getTime() > p.windowMinutes * 60_000) throw new Error(`Undo is only possible within ${p.windowMinutes} minutes.`);

    // Same lock order as redeem: wallet first, then restaurant.
    const wr = await tx.$queryRaw<{ current_balance: Prisma.Decimal; status: string; stop_reason: string | null; expires_at: Date }[]>`SELECT current_balance, status::text AS status, stop_reason, expires_at FROM guest_wallets WHERE id = ${orig.walletId}::uuid FOR UPDATE`;
    const rr = await tx.$queryRaw<{ payable_balance: Prisma.Decimal }[]>`SELECT payable_balance FROM restaurants WHERE id = ${orig.restaurantId}::uuid FOR UPDATE`;
    const w = wr[0], r = rr[0];
    if (!w || !r) throw new Error('Charge not found');
    if (await tx.transaction.findUnique({ where: { reversesId: orig.id } })) throw new Error('This charge was already reversed');
    if (D(r.payable_balance).lt(orig.amount)) throw new Error('The partner has already been paid for this amount. Correct it with accounting.');

    // A paused, cancelled or expired coupon can't be used, so its charges can't be undone either.
    const blocked = cardBlockReason(w);
    if (blocked) throw new Error(`Cannot undo: ${blocked}`);
    const newBal = D(w.current_balance).plus(orig.amount);
    await tx.guestWallet.update({ where: { id: orig.walletId }, data: { currentBalance: newBal, updatedAt: new Date() } });
    await tx.restaurant.update({ where: { id: orig.restaurantId }, data: { payableBalance: { decrement: orig.amount } } });
    await tx.transaction.create({
      data: {
        idempotencyKey: `reverse:${orig.id}`, walletId: orig.walletId, restaurantId: orig.restaurantId, type: 'REVERSAL', amount: orig.amount,
        balanceAfter: newBal, status: 'APPROVED', actor: p.actor, reversesId: orig.id
      }
    });
    return { restored: true, walletId: orig.walletId, restaurantId: orig.restaurantId };
  }, TX);
  invalidateCashierCache(out.restaurantId);
  syncWallets([out.walletId]);
  return { restored: out.restored };
}

/** Issue a new QR for a pass. The old QR stops working immediately (and the Google Wallet pass gets the new one). */
export async function replaceQr(walletId: string): Promise<string> {
  const token = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ serial_number: string; qr_version: number }[]>`SELECT serial_number, qr_version FROM guest_wallets WHERE id = ${walletId}::uuid FOR UPDATE`;
    const w = rows[0];
    if (!w) throw new Error('Coupon not found');
    const v = w.qr_version + 1;
    const t = await signPassToken(w.serial_number, v);
    await tx.guestWallet.update({ where: { id: walletId }, data: { passToken: t, qrVersion: v, updatedAt: new Date() } });
    return t;
  }, TX);
  syncWallets([walletId]);
  return token;
}

/** Refuses new credit for a disabled company, or beyond its limit of unspent credit (0 = no limit). Locks the company. */
export async function assertCreditRoom(tx: Prisma.TransactionClient, companyId: string, amt: Prisma.Decimal) {
  const locked = await tx.$queryRaw<{ credit_limit: Prisma.Decimal; active: boolean }[]>`SELECT credit_limit, active FROM companies WHERE id = ${companyId}::uuid FOR UPDATE`;
  if (!locked[0]) throw new Error('Select a company from the list');
  if (!locked[0].active) throw new Error('This company is disabled');
  const limit = D(locked[0].credit_limit);
  if (!limit.gt(0)) return;
  const agg = await tx.guestWallet.aggregate({
    where: {
      companyId,
      expiresAt: { gt: new Date() },
      OR: [{ status: 'ACTIVE' }, { status: 'SUSPENDED', OR: [{ stopReason: null }, { stopReason: { not: 'CANCELLED' } }] }]
    },
    _sum: { currentBalance: true }
  });
  const outstanding = D(agg._sum.currentBalance ?? 0);
  if (outstanding.plus(amt).gt(limit)) throw new Error(`Company credit limit exceeded (unspent ${fmt(outstanding)} of ${fmt(limit)} SAR)`);
}

export async function createPass(p: { companyId: string; guestName: string; roomOrRef: string; amount: string; expiresAt: Date; actor: string; phone?: string | null; email?: string | null; note?: string | null }) {
  const amt = D(p.amount);
  if (!amt.gt(0) || amt.decimalPlaces() > 2) throw new Error('Enter a valid amount');
  if (p.expiresAt.getTime() <= Date.now()) throw new Error('Expiry must be in the future');
  const serial = crypto.randomUUID();
  const token = await signPassToken(serial, 1);

  return prisma.$transaction(async (tx) => {
    await assertCreditRoom(tx, p.companyId, amt);
    const w = await tx.guestWallet.create({
      data: { passToken: token, serialNumber: serial, guestName: p.guestName, roomOrRef: p.roomOrRef, companyId: p.companyId, initialBalance: amt, currentBalance: amt, expiresAt: p.expiresAt, phone: p.phone ?? null, email: p.email ?? null, note: p.note ?? null }
    });
    // Every new guest is kept in the guest store. An existing name is only changed from the Guests screen;
    // the company follows the newest card.
    await tx.guest.upsert({ where: { idNo: p.roomOrRef }, create: { idNo: p.roomOrRef, name: p.guestName, phone: p.phone, email: p.email, companyId: p.companyId }, update: { phone: p.phone ?? undefined, email: p.email ?? undefined, companyId: p.companyId } });
    await tx.transaction.create({ data: { idempotencyKey: `issue:${w.id}`, walletId: w.id, type: 'ISSUANCE', amount: amt, balanceAfter: amt, status: 'APPROVED', actor: p.actor } });
    return w;
  }, TX);
}
