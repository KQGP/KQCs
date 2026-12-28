'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, FileText } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { DateRange } from '@/components/DateRange';
import { Badge, BusyButton, Field, Modal, PageHeader, Stat, useUI } from '@/components/ui';
import { api, getCached, invalidateCache, money, noLeadingZero, payNo, riyadhToday, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type R = { id: string; code: string | null; name: string; active: boolean; archived: boolean; payable: string; settlements: { id: string; number: number; at: string; amount: string; note: string | null }[] };
type P = { id: string; number: number; at: string; restaurant: string; amount: string; note: string | null; by: string | null; voided: boolean };

export default function Payouts() {
  const { t, lang } = useLang();
  const { toast, prompt } = useUI();
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  const today = riyadhToday();
  const [rs, setRs] = useState<R[] | null>(() => getCached<R[]>('/api/accounting/restaurants'));
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const [restaurantId, setRestaurantId] = useState('');
  const histUrl = `/api/accounting/payouts?from=${range.from}&to=${range.to}&restaurantId=${restaurantId}`;
  const [hist, setHist] = useState<{ total: string; rows: P[] } | null>(() => getCached(histUrl));
  const [pay, setPay] = useState<{ r: R; amount: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadBalances = useCallback(async () => { const r = await api('/api/accounting/restaurants'); if (r.ok) setRs(r.data); }, []);
  const loadHist = useCallback(async () => {
    const cached = getCached<{ total: string; rows: P[] }>(histUrl);
    if (cached) setHist(cached);
    const r = await api(histUrl);
    if (r.ok) setHist(r.data);
  }, [histUrl]);
  useEffect(() => { loadBalances(); }, [loadBalances]);
  useEffect(() => { void loadHist(); }, [loadHist]);
  useRefetchOnFocus(() => { loadBalances(); loadHist(); });
  useLive(() => { loadBalances(); loadHist(); });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!pay) return; setBusy(true);
    const r = await api('/api/accounting/settle', { body: { restaurantId: pay.r.id, amount: pay.amount, note: pay.note } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(`${payNo(r.data.number)} ${t('recorded', 'تم تسجيلها')}`); setPay(null); loadBalances(); loadHist();
  }

  async function voidPayout(p: P) {
    const reason = await prompt({ title: `${t('Void payout', 'إلغاء الدفعة')} ${payNo(p.number)}`, label: t('Reason', 'السبب'), note: t('The amount becomes owed to the partner again.', 'يعود المبلغ مستحقاً للشريك.') });
    if (!reason) return;
    const r = await api(`/api/accounting/payouts/${p.id}`, { method: 'DELETE', body: { reason } });
    if (!r.ok) return toast(r.data.error, 'bad');
    invalidateCache('/api/accounting/'); toast(t('Payout voided', 'تم إلغاء الدفعة')); loadBalances(); loadHist();
  }

  const balCols: Col<R>[] = [
    { header: t('Partner', 'الشريك'), primary: true, cell: (r) => <span><b>{r.name}</b> {!r.active && <Badge tone="bad">{t('Disabled', 'معطل')}</Badge>}</span> },
    { header: t('Amount owed', 'المبلغ المستحق'), cell: (r) => <b className="text-lg tabular-nums">{money(r.payable)} <span className="text-xs font-medium text-ink/50">SAR</span></b> },
    { header: t('Last payments', 'آخر الدفعات'), hideOnMobile: true, cell: (r) => <span className="text-xs text-ink/70">{r.settlements.length ? r.settlements.map((s) => <span key={s.id} className="block"><span className="font-mono" dir="ltr">{payNo(s.number)}</span> · {new Date(s.at).toLocaleDateString(loc)} · <b>{money(s.amount)}</b></span>) : '—'}</span> },
    { header: '', actions: true, cell: (r) => <button className="btn btn-sm" disabled={Number(r.payable) <= 0} onClick={() => setPay({ r, amount: r.payable, note: '' })}><Banknote size={14} />{t('Record payout', 'تسجيل دفعة')}</button> }
  ];
  const histCols: Col<P>[] = [
    { header: t('Voucher', 'السند'), primary: true, cell: (p) => <Link className="font-mono font-bold text-brand hover:underline" dir="ltr" href={`/erp/payouts/${p.id}`}>{payNo(p.number)}</Link> },
    { header: t('Date', 'التاريخ'), cell: (p) => <span className="whitespace-nowrap">{new Date(p.at).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })}</span> },
    { header: t('Partner', 'الشريك'), cell: (p) => <b>{p.restaurant}</b> },
    { header: t('Note', 'ملاحظة'), hideOnMobile: true, cell: (p) => <span className="text-ink/60">{p.note ?? '—'}</span> },
    { header: t('By', 'بواسطة'), hideOnMobile: true, cell: (p) => <span className="text-ink/60">{p.by ?? '—'}</span> },
    { header: t('Amount (SAR)', 'المبلغ (ريال)'), end: true, cell: (p) => <><b className={`tabular-nums ${p.voided ? 'text-ink/40 line-through' : ''}`}>{money(p.amount)}</b>{p.voided && <Badge tone="muted">{t('Void', 'ملغاة')}</Badge>}</> },
    { header: '', actions: true, cell: (p) => <><Link className="btn-ghost btn-sm" href={`/erp/payouts/${p.id}`}><FileText size={13} />{t('Voucher', 'السند')}</Link>{!p.voided && <button className="btn-danger btn-sm" onClick={() => voidPayout(p)}>{t('Void', 'إلغاء')}</button>}</> }
  ];

  return (
    <>
      <PageHeader title={t('Partner payouts', 'مستحقات الشركاء')} subtitle={t('What is owed to each partner. Record a payout after you transfer the money, and print its voucher.', 'ما يستحقه كل شريك. سجّل الدفعة بعد التحويل واطبع السند.')} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label={t('Total owed to partners', 'إجمالي المستحق للشركاء')} value={rs ? money(rs.reduce((s, r) => s + Number(r.payable), 0)) : null} unit="SAR" tone="warn" />
        <Stat label={t('Paid in selected period', 'المدفوع في الفترة المحددة')} value={hist ? money(hist.total) : null} unit="SAR" tone="ok" />
      </div>
      <section className="card !p-0"><h2 className="border-b border-ink/10 p-4 text-lg font-bold">{t('Balances', 'الأرصدة')}</h2><DataTable rows={rs ? rs.filter((r) => !r.archived) : null} cols={balCols} rowKey={(r) => r.id} empty={t('No partners yet.', 'لا يوجد شركاء بعد.')} /></section>

      <section className="card !p-0">
        <div className="space-y-3 border-b border-ink/10 p-4">
          <h2 className="text-lg font-bold">{t('Payment history', 'سجل الدفعات')}</h2>
          <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
          <select className="input !w-auto" aria-label="Partner" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}><option value="">{t('All partners', 'كل الشركاء')}</option>{rs?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </div>
        <DataTable rows={hist?.rows ?? null} cols={histCols} rowKey={(p) => p.id} empty={t('No payouts in this period.', 'لا توجد دفعات في هذه الفترة.')} />
      </section>

      {pay && (
        <Modal title={`${t('Payout to', 'دفعة إلى')} ${pay.r.name}`} onClose={() => setPay(null)}>
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-ink/70">{t('Currently owed', 'المستحق حالياً')}: <b>{money(pay.r.payable)} SAR</b></p>
            <Field label={t('Amount paid (SAR)', 'المبلغ المدفوع (ريال)')}><input className="input" required autoFocus inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: noLeadingZero(e.target.value) })} /></Field>
            <Field label={t('Note (optional), e.g. transfer reference', 'ملاحظة (اختياري) مثل رقم التحويل')}><input className="input" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setPay(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Record payout', 'تسجيل الدفعة')}</BusyButton></div>
          </form>
        </Modal>
      )}
    </>
  );
}
