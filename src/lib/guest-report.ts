import { prisma } from './db';
import { parseRange } from './dates';
import { cardLabel } from './card-no';

export type Op = { at: Date; source: 'ours' | 'partners'; action: string; card: string; amount: string | null; by: string; note: string };
const NAMES: Record<string, string> = { issue: 'Card issued / إصدار كرت', topup: 'Credit added / إضافة رصيد', REDEMPTION: 'Purchase / شراء', REVERSAL: 'Purchase reversed / إلغاء شراء', EXPIRY_VOID: 'Balance voided / إبطال رصيد' };

export async function guestReport(id: string, fromQ: string | null, toQ: string | null) {
  const { start, end, from, to } = parseRange(fromQ, toQ);
  const wallets = await prisma.guestWallet.findMany({
    where: { roomOrRef: id },
    select: { id: true, cardNo: true, guestName: true, createdAt: true, currentBalance: true, status: true, note: true, company: { select: { name: true } },
      transactions: { where: { createdAt: { gte: start, lte: end } }, select: { createdAt: true, type: true, status: true, amount: true, idempotencyKey: true, actor: true, declineReason: true, restaurant: { select: { name: true } }, reversedBy: { select: { id: true } } } } }
  });
  // Staff actions that move no money (stop, resume, extend, replace QR, sending) live in the audit log.
  const logs = await prisma.auditLog.findMany({ where: { createdAt: { gte: start, lte: end }, target: { endsWith: `(${id})` }, action: { startsWith: 'pass.', notIn: ['pass.issue', 'pass.topup'] } } });
  const totals = { cards: 0, issued: 0, topups: 0, spent: 0, voided: 0, balance: 0 };
  const ops: Op[] = logs.map((l) => ({ at: l.createdAt, source: 'ours', action: l.action.replace('pass.', ''), card: '', amount: null, by: l.actor, note: '' }));
  for (const w of wallets) {
    if (w.createdAt >= start && w.createdAt <= end) totals.cards++;
    if (w.status === 'ACTIVE') totals.balance += Math.round(Number(w.currentBalance) * 100);
    for (const t of w.transactions) {
      const h = Math.round(Number(t.amount) * 100); // whole halalas keep sums exact
      const key = t.type === 'ISSUANCE' ? (t.idempotencyKey.startsWith('issue:') ? 'issue' : 'topup') : t.type;
      const declined = t.status === 'DECLINED';
      if (!declined) {
        if (key === 'issue') totals.issued += h; else if (key === 'topup') totals.topups += h;
        else if (key === 'REDEMPTION' && !t.reversedBy) totals.spent += h; else if (key === 'EXPIRY_VOID') totals.voided += h;
      }
      ops.push({ at: t.createdAt, source: key === 'REDEMPTION' || key === 'REVERSAL' ? 'partners' : 'ours', action: (NAMES[key] ?? key) + (declined ? ' (declined / مرفوض)' : ''),
        card: `${cardLabel(w.cardNo)} · ${w.company.name}`, amount: (h / 100).toFixed(2), by: [t.restaurant?.name, t.actor].filter(Boolean).join(' · '), note: (key === 'issue' ? w.note : t.declineReason) ?? '' });
    }
  }
  for (const k of ['issued', 'topups', 'spent', 'voided', 'balance'] as const) totals[k] /= 100;
  ops.sort((a, b) => b.at.getTime() - a.at.getTime());
  return { from, to, name: wallets[0]?.guestName ?? id, totals, ops };
}
