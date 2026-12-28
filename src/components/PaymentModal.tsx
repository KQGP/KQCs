'use client';
import { useEffect, useState } from 'react';
import { BusyButton, Field, Modal, useUI } from './ui';
import { useLang } from './Lang';
import { api, money, noLeadingZero, riyadhToday, addDays } from '@/lib/client';

export type PayTarget = { kind: 'company' | 'partner'; id: string; name: string; closedTo: string | null };

/** Register a payment that settles an account up to a chosen day. */
export function PaymentModal({ target, onClose, onSaved }: { target: PayTarget; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang();
  const { toast } = useUI();
  const yesterday = addDays(riyadhToday(), -1);
  const [upTo, setUpTo] = useState(yesterday);
  const [due, setDue] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setDue(null); setAmount('');
    api<{ due: string }>(`/api/accounts/payments?kind=${target.kind}&id=${target.id}&upTo=${upTo}`, { noCache: true }).then((r) => {
      if (!live || !r.ok) return;
      setDue(r.data.due); setAmount(Number(r.data.due) > 0 ? r.data.due : '');
    });
    return () => { live = false; };
  }, [target.kind, target.id, upTo]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await api('/api/accounts/payments', { body: { kind: target.kind, id: target.id, amount, upTo, reference } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Payment registered', 'تم تسجيل الدفعة')); onSaved(); onClose();
  }

  const left = due === null ? 0 : Math.round((Number(due) - Number(amount || 0)) * 100) / 100;
  return (
    <Modal title={`${target.kind === 'company' ? t('Payment received from', 'دفعة مستلمة من') : t('Payment to', 'دفعة إلى')} ${target.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('Settle up to (end of day)', 'التسوية حتى (نهاية يوم)')}><input type="date" className="input" required min={target.closedTo ?? undefined} max={yesterday} value={upTo} onChange={(e) => e.target.value && setUpTo(e.target.value)} /></Field>
        <p className="rounded-xl bg-ink/5 p-3 text-sm">{t('Due up to this day', 'المستحق حتى هذا اليوم')}: <b className="tabular-nums">{due === null ? '…' : `${money(due)} SAR`}</b></p>
        <Field label={t('Amount (SAR)', 'المبلغ (ريال)')}><input className="input" required inputMode="decimal" value={amount} onChange={(e) => setAmount(noLeadingZero(e.target.value))} /></Field>
        {left > 0 && amount && <p className="text-xs text-warn">{t(`${money(left)} SAR stays due.`, `يبقى ${money(left)} ريال مستحقاً.`)}</p>}
        <Field label={t('ERP / transfer reference (optional)', 'مرجع نظام ERP أو التحويل (اختياري)')}><input className="input" dir="ltr" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy} disabled={!(Number(due) > 0)}>{t('Register payment', 'تسجيل الدفعة')}</BusyButton></div>
      </form>
    </Modal>
  );
}
