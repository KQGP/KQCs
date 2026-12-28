'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Banknote, Download, Printer } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DateRange } from '@/components/DateRange';
import { DataTable, type Col } from '@/components/DataTable';
import { Letterhead, Meta, type Issuer } from '@/components/Doc';
import { PaymentModal } from '@/components/PaymentModal';
import { Badge, Skeleton, useUI } from '@/components/ui';
import { api, money, riyadhToday, addDays, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';
import type { StatementLine as Line } from '@/lib/accounts';

type St = {
  kind: 'company' | 'partner'; account: { id: string; name: string; balance: string; closedTo: string | null };
  from: string; to: string; issuer: Issuer; opening: string; purchases: string; paid: string; closing: string; lines: Line[];
};

export default function Statement() {
  const { t, lang } = useLang();
  const { prompt, toast } = useUI();
  const { kind, id } = useParams<{ kind: 'company' | 'partner'; id: string }>();
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  // Empty until chosen: the first load starts at the open (unsettled) period.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [st, setSt] = useState<St | null>(null);
  const [failed, setFailed] = useState('');
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    api<{ companies: St['account'][]; partners: St['account'][] }>('/api/accounts').then((r) => {
      if (!r.ok) return setFailed(t('Could not load the account.', 'تعذر تحميل الحساب.'));
      const a = (kind === 'company' ? r.data.companies : r.data.partners).find((x) => x.id === id);
      const today = riyadhToday();
      const from = a?.closedTo ? addDays(a.closedTo, 1) : `${today.slice(0, 8)}01`;
      setRange({ from: from > today ? today : from, to: today });
    });
  }, [kind, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const qs = range ? `kind=${kind}&id=${id}&from=${range.from}&to=${range.to}` : '';
  const load = useCallback(async () => {
    if (!qs) return;
    const r = await api<St & { error?: string }>(`/api/accounts/statement?${qs}`);
    if (r.ok) { setSt(r.data); setFailed(''); } else setFailed(r.data.error ?? 'Error');
  }, [qs]);
  useEffect(() => { load(); }, [load]);
  useRefetchOnFocus(load);
  useLive(load);

  async function voidPayment(l: Line) {
    const reason = await prompt({ title: t('Void this payment?', 'إلغاء هذه الدفعة؟'), label: t('Reason', 'السبب'), note: t('The amount becomes due again.', 'يعود المبلغ مستحقاً.') });
    if (!reason) return;
    const r = await api('/api/accounts/payments', { method: 'DELETE', body: { id: l.id, reason } });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Payment voided', 'تم إلغاء الدفعة')); load();
  }

  const typeLabel = { PURCHASE: t('Purchase', 'عملية شراء'), REVERSAL: t('Cancellation', 'إلغاء شراء'), PAYMENT: t('Payment', 'دفعة') };
  const cols: Col<Line>[] = [
    { header: t('Date', 'التاريخ'), cell: (l) => <span className="whitespace-nowrap">{new Date(l.at).toLocaleDateString(loc)}</span> },
    { header: t('Details', 'البيان'), primary: true, cell: (l) => l.type === 'PAYMENT'
      ? <span><Badge tone={l.voided ? 'muted' : 'ok'}>{l.voided ? t('Voided payment', 'دفعة ملغاة') : typeLabel.PAYMENT}</Badge> <span className="text-xs text-ink/60">{t('up to', 'حتى')} <span dir="ltr">{l.periodTo}</span>{l.reference && <> · <span dir="ltr">{l.reference}</span></>}{l.voidReason && ` · ${l.voidReason}`}</span></span>
      : <span><b>{l.guest}</b> <span className="text-ink/50">· {l.room}{kind === 'company' && ` · ${l.partner}`}</span>{l.type === 'REVERSAL' && <> <Badge tone="warn">{typeLabel.REVERSAL}</Badge></>}</span> },
    { header: t('Amount', 'المبلغ'), end: true, cell: (l) => <b className={`tabular-nums ${l.voided ? 'text-ink/40 line-through' : ''}`}>{money(l.amount)}</b> },
    { header: t('Balance', 'الرصيد'), end: true, cell: (l) => <span className="tabular-nums">{money(l.balance)}</span> },
    { header: '', actions: true, cell: (l) => l.type === 'PAYMENT' && !l.voided && <button className="btn-danger btn-sm no-print" onClick={() => voidPayment(l)}>{t('Void', 'إلغاء')}</button> }
  ];

  return (
    <>
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link href="/accounts" className="btn-ghost btn-sm"><ArrowLeft size={14} className="rtl:rotate-180" />{t('Accounts', 'الحسابات')}</Link>
        {st && <div className="flex flex-wrap gap-2">
          <a className="btn-ghost" href={`/api/accounts/statement?${qs}&format=csv`}><Download size={16} />CSV</a>
          <button className="btn-ghost" onClick={() => window.print()}><Printer size={16} />{t('Print / PDF', 'طباعة / PDF')}</button>
          <button className="btn" disabled={Number(st.account.balance) <= 0} onClick={() => setPaying(true)}><Banknote size={16} />{t('Register payment', 'تسجيل دفعة')}</button>
        </div>}
      </div>
      {range && <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />}
      {failed && <div role="alert" className="card text-center text-sm text-bad">{failed}</div>}
      {!st && !failed && <div className="card space-y-3"><Skeleton className="h-12" /><Skeleton className="h-24" /></div>}
      {st && (
        <article className="doc card space-y-5 !p-6 sm:!p-8">
          <Letterhead issuer={st.issuer} title={t('Account statement', 'كشف حساب')} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Meta label={kind === 'company' ? t('Company', 'الشركة') : t('Partner', 'الشريك')}>{st.account.name}</Meta>
            <Meta label={t('Period', 'الفترة')}><span dir="ltr">{st.from} → {st.to}</span></Meta>
            <Meta label={t('Settled up to', 'مسوّى حتى')}><span dir="ltr">{st.account.closedTo ?? '—'}</span></Meta>
          </div>
          <div className="grid gap-3 rounded-xl bg-ink/[.04] p-4 text-sm sm:grid-cols-4">
            <Meta label={t('Opening balance', 'رصيد أول المدة')}>{money(st.opening)} SAR</Meta>
            <Meta label={t('Purchases', 'المشتريات')}>+ {money(st.purchases)} SAR</Meta>
            <Meta label={t('Payments', 'المدفوعات')}>− {money(st.paid)} SAR</Meta>
            <Meta label={t('Closing balance', 'رصيد آخر المدة')}><b className="text-base">{money(st.closing)} SAR</b></Meta>
          </div>
          <DataTable rows={st.lines} cols={cols} rowKey={(l) => l.id} empty={t('Nothing in this period.', 'لا توجد حركات في هذه الفترة.')} />
        </article>
      )}
      {paying && st && <PaymentModal target={{ kind, id, name: st.account.name, closedTo: st.account.closedTo }} onClose={() => setPaying(false)} onSaved={load} />}
    </>
  );
}
