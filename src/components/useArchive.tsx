'use client';
import { useState } from 'react';
import { useLang } from './Lang';
import { Modal, useUI } from './ui';
import { api } from '@/lib/client';

type Reason = { code: 'CARD_BALANCE' | 'UNPAID_INVOICES' | 'UNINVOICED' | 'OWED'; value: string };

/** Owner-only archive / restore with a "is everything settled?" check first. */
export function useArchive(kind: 'company' | 'merchant', reload: () => void) {
  const { t } = useLang();
  const { confirm, toast } = useUI();
  const [blocked, setBlocked] = useState<{ name: string; reasons: Reason[] } | null>(null);

  const say = (r: Reason) => ({
    CARD_BALANCE: t(`Coupons still hold ${r.value} SAR. Let them expire or cancel them first.`, `ما زالت القسائم تحمل ${r.value} ريال. دعها تنتهي أو ألغها أولاً.`),
    UNPAID_INVOICES: t(`${r.value} invoice(s) are still unpaid.`, `توجد ${r.value} فاتورة غير مدفوعة.`),
    UNINVOICED: t(`${r.value} SAR of purchases are not invoiced yet (or are over-invoiced).`, `يوجد ${r.value} ريال من المشتريات غير مفوترة (أو مفوترة بالزيادة).`),
    OWED: t(`${r.value} SAR is still owed to this merchant. Record the payout first.`, `ما زال هناك ${r.value} ريال مستحقة لهذا التاجر. سجّل الدفعة أولاً.`)
  })[r.code];

  async function archive(e: { id: string; name: string }) {
    const c = await api('/api/admin/archive', { body: { kind, id: e.id, action: 'check' } });
    if (!c.ok) return toast(c.data.error, 'bad');
    if (!c.data.settled) return setBlocked({ name: e.name, reasons: c.data.reasons });
    if (!(await confirm({
      title: t('Archive this account?', 'أرشفة هذا الحساب؟'),
      message: t(`${e.name} is fully settled. It will be hidden from lists and cannot be used again, but all its transactions, invoices and payouts stay in the books. You can restore it later.`, `${e.name} مُسوّى بالكامل. سيُخفى من القوائم ولا يمكن استخدامه، لكن تبقى كل عملياته وفواتيره ودفعاته في السجلات. يمكنك استعادته لاحقاً.`),
      confirmText: t('Archive', 'أرشفة'), danger: true
    }))) return;
    const r = await api('/api/admin/archive', { body: { kind, id: e.id, action: 'archive' } });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Archived', 'تمت الأرشفة')); reload();
  }

  async function restore(e: { id: string; name: string }) {
    const r = await api('/api/admin/archive', { body: { kind, id: e.id, action: 'restore' } });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Restored. Enable it again when you want to use it.', 'تمت الاستعادة. فعّله عندما تريد استخدامه.')); reload();
  }

  const dialog = blocked && (
    <Modal title={t('Not settled yet', 'لم تُسوَّ الحسابات بعد')} onClose={() => setBlocked(null)}>
      <div className="space-y-3">
        <p className="text-sm">{t(`${blocked.name} cannot be archived until:`, `لا يمكن أرشفة ${blocked.name} حتى:`)}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm">{blocked.reasons.map((r) => <li key={r.code}>{say(r)}</li>)}</ul>
        <div className="flex justify-end"><button className="btn" onClick={() => setBlocked(null)}>{t('OK', 'حسناً')}</button></div>
      </div>
    </Modal>
  );
  return { archive, restore, dialog };
}
