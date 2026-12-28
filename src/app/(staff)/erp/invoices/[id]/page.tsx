'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Ban, CheckCircle2, Printer } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { Letterhead, Meta, type Issuer } from '@/components/Doc';
import { DataTable, type Col } from '@/components/DataTable';
import { Skeleton, useUI } from '@/components/ui';
import { api, invNo, money } from '@/lib/client';
import { useLive } from '@/lib/live';

type L = { at: string; guest: string; room: string; restaurant: string; kind: string; amount: string };
type Inv = { id: string; issuer: Issuer; number: number; company: { name: string; email: string }; from: string; to: string; subtotal: string; vatPercent: string; vatAmount: string; total: string; status: 'ISSUED' | 'PAID' | 'VOID'; lines: L[]; note: string | null; issuedBy: string; createdAt: string; paidAt: string | null; paymentRef: string | null; voidReason: string | null };

export default function InvoiceDoc() {
  const { t, lang } = useLang();
  const { prompt, toast } = useUI();
  const { id } = useParams<{ id: string }>();
  const [inv, setInv] = useState<Inv | null>(null);
  const [missing, setMissing] = useState(false);
  const load = useCallback(async () => { const r = await api(`/api/accounting/invoices/${id}`); r.ok ? setInv(r.data) : setMissing(true); }, [id]);
  useEffect(() => { load(); }, [load]);
  useLive(load);
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';

  async function pay() {
    if (!inv) return;
    const ref = await prompt({ title: t('Mark as paid', 'تسجيل كمدفوعة'), label: t('Payment reference (optional)', 'مرجع الدفع (اختياري)'), optional: true });
    if (ref === null) return;
    const r = await api('/api/accounting/invoices', { method: 'PATCH', body: { id: inv.id, action: 'PAY', ref } });
    r.ok ? (toast(t('Marked as paid', 'تم التسجيل كمدفوعة')), load()) : toast(r.data.error, 'bad');
  }
  async function voidIt() {
    if (!inv) return;
    const reason = await prompt({ title: t('Void invoice', 'إلغاء الفاتورة'), label: t('Reason', 'السبب') });
    if (!reason) return;
    const r = await api('/api/accounting/invoices', { method: 'PATCH', body: { id: inv.id, action: 'VOID', reason } });
    r.ok ? (toast(t('Invoice voided', 'تم إلغاء الفاتورة')), load()) : toast(r.data.error, 'bad');
  }

  async function unpay() {
    if (!inv) return;
    const reason = await prompt({ title: t('Mark as unpaid', 'إعادتها غير مدفوعة'), label: t('Reason', 'السبب') });
    if (!reason) return;
    const r = await api('/api/accounting/invoices', { method: 'PATCH', body: { id: inv.id, action: 'UNPAY', reason } });
    r.ok ? (toast(t('Marked as unpaid', 'أصبحت غير مدفوعة')), load()) : toast(r.data.error, 'bad');
  }

  const cols: Col<L>[] = [
    { header: t('Date', 'التاريخ'), cell: (l) => <span className="whitespace-nowrap">{new Date(l.at).toLocaleDateString(loc)}</span> },
    { header: t('Guest', 'الضيف'), primary: true, cell: (l) => <span><b>{l.guest}</b> <span className="text-ink/50">· {l.room}</span></span> },
    { header: t('Partner', 'الشريك'), cell: (l) => l.restaurant },
    { header: t('Amount (SAR)', 'المبلغ (ريال)'), end: true, cell: (l) => <b className="tabular-nums">{money(l.amount)}</b> }
  ];

  if (missing) return <div className="card py-12 text-center">{t('Invoice not found.', 'الفاتورة غير موجودة.')} <Link className="text-brand underline" href="/erp/invoices">{t('Back', 'رجوع')}</Link></div>;
  if (!inv) return <div className="card space-y-3"><Skeleton className="h-14" /><Skeleton className="h-24" />{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>;

  return (
    <>
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link href="/erp/invoices" className="btn-ghost btn-sm"><ArrowLeft size={14} className="rtl:rotate-180" />{t('All invoices', 'كل الفواتير')}</Link>
        <div className="flex flex-wrap gap-2">
          {inv.status === 'ISSUED' && <button className="btn" onClick={pay}><CheckCircle2 size={16} />{t('Mark paid', 'تسجيل الدفع')}</button>}
          {inv.status === 'ISSUED' && <button className="btn-danger" onClick={voidIt}><Ban size={16} />{t('Void', 'إلغاء')}</button>}
          {inv.status === 'PAID' && <button className="btn-ghost" onClick={unpay}>{t('Mark unpaid', 'غير مدفوعة')}</button>}
          <button className="btn-ghost" onClick={() => window.print()}><Printer size={16} />{t('Print / PDF', 'طباعة / PDF')}</button>
        </div>
      </div>
      <article className="doc card mx-auto w-full max-w-3xl space-y-5 !p-6 sm:!p-10">
        <Letterhead issuer={inv.issuer} title={t('Invoice', 'فاتورة')} number={invNo(inv.number)} stamp={inv.status === 'PAID' ? t('Paid', 'مدفوعة') : inv.status === 'VOID' ? t('Void', 'ملغاة') : undefined} tone={inv.status === 'VOID' ? 'bad' : 'ok'} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Meta label={t('Bill to', 'الفاتورة إلى')}>{inv.company.name}{inv.company.email && <span className="block text-xs font-normal text-ink/60">{inv.company.email}</span>}</Meta>
          <Meta label={t('Service period', 'فترة الخدمة')}><span dir="ltr">{inv.from} → {inv.to}</span></Meta>
          <Meta label={t('Issued', 'تاريخ الإصدار')}>{new Date(inv.createdAt).toLocaleDateString(loc)}</Meta>
        </div>
        <p className="text-sm text-ink/70">{t('Guest purchases at partners during the period:', 'مشتريات الضيوف لدى الشركاء خلال الفترة:')}</p>
        <DataTable rows={inv.lines} cols={cols} rowKey={(l) => `${l.at}${l.guest}${l.amount}${l.restaurant}`} empty="—" />
        <div className="ms-auto w-full max-w-xs space-y-1 text-sm">
          {/* Only invoices issued before tax was removed carry an amount here; their totals must still add up. */}
          {Number(inv.vatAmount) > 0 && <>
            <div className="flex justify-between"><span className="text-ink/60">{t('Subtotal', 'المجموع')}</span><span className="tabular-nums">{money(inv.subtotal)}</span></div>
            <div className="flex justify-between"><span className="text-ink/60">{t('VAT', 'الضريبة')} {Number(inv.vatPercent)}%</span><span className="tabular-nums">{money(inv.vatAmount)}</span></div>
          </>}
          <div className="flex justify-between border-t-2 border-ink pt-2 text-lg font-bold"><span>{t('Total', 'الإجمالي')}</span><span className="tabular-nums">{money(inv.total)} SAR</span></div>
        </div>
        {inv.note && <p className="rounded-lg bg-ink/[.04] p-3 text-sm">{inv.note}</p>}
        {inv.status === 'PAID' && <p className="text-sm text-ok">{t('Paid on', 'دُفعت في')} {inv.paidAt && new Date(inv.paidAt).toLocaleDateString(loc)}{inv.paymentRef ? ` · ${t('Ref', 'المرجع')}: ${inv.paymentRef}` : ''}</p>}
        {inv.status === 'VOID' && <p className="text-sm text-bad">{t('Voided', 'أُلغيت')}: {inv.voidReason}</p>}
        <footer className="border-t border-ink/10 pt-3 text-xs text-ink/50">{t('Prepared by', 'أعدها')} {inv.issuedBy} · {inv.issuer.name}</footer>
      </article>
    </>
  );
}
