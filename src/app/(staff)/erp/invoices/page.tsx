'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Eye, FilePlus2, Ban } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, BusyButton, Field, Modal, PageHeader, Stat, useUI } from '@/components/ui';
import { api, getCached, invNo, money, riyadhToday, useRefetchOnFocus } from '@/lib/client';

type I = { id: string; number: number; company: string; from: string; to: string; subtotal: string; vatPercent: string; vatAmount: string; total: string; status: 'ISSUED' | 'PAID' | 'VOID'; createdAt: string; paidAt: string | null };

export default function Invoices() {
  const { t, lang } = useLang();
  const { prompt, toast } = useUI();
  const router = useRouter();
  const [rows, setRows] = useState<I[] | null>(() => getCached<I[]>('/api/accounting/invoices'));
  const [tab, setTab] = useState<'ALL' | I['status']>('ALL');
  const [cos, setCos] = useState<{ id: string; name: string }[]>(() => getCached('/api/companies?lite=1') ?? []);
  const [form, setForm] = useState<{ companyId: string; from: string; to: string; vat: string; note: string } | null>(null);
  const [preview, setPreview] = useState<{ loading: boolean; total: number; purchases: number; lines: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await api('/api/accounting/invoices'); if (r.ok) setRows(r.data); }, []);
  useEffect(() => { load(); api('/api/companies?lite=1').then((r) => r.ok && setCos(r.data)); }, [load]);
  useRefetchOnFocus(load);

  // Live invoice preview before creating (reuses cached/fast statement endpoint).
  useEffect(() => {
    if (!form?.companyId || !form.from || !form.to || form.from > form.to) { setPreview(null); return; }
    const url = `/api/accounting/statement?kind=company&id=${form.companyId}&from=${form.from}&to=${form.to}`;
    const cached = getCached<{ total: string; purchases: number; lines: unknown[] }>(url);
    if (cached) {
      setPreview({ loading: false, total: Number(cached.total), purchases: cached.purchases, lines: cached.lines.length });
      return;
    }
    const ac = new AbortController();
    setPreview({ loading: true, total: 0, purchases: 0, lines: 0 });
    api<{ total: string; purchases: number; lines: unknown[] }>(url, { signal: ac.signal })
      .then((r) => {
        if (ac.signal.aborted) return;
        if (r.ok) setPreview({ loading: false, total: Number(r.data.total), purchases: r.data.purchases, lines: r.data.lines.length });
        else setPreview(null);
      })
      .catch(() => { if (!ac.signal.aborted) setPreview(null); });
    return () => ac.abort();
  }, [form?.companyId, form?.from, form?.to]);
  const d = (s: string) => new Date(s).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB');

  const shown = rows ? rows.filter((i) => tab === 'ALL' || i.status === tab) : null;
  const sum = (s: I['status']) => (rows ?? []).filter((i) => i.status === s).reduce((a, i) => a + Number(i.total), 0);
  const tone = (s: I['status']) => (s === 'PAID' ? 'ok' : s === 'VOID' ? 'muted' : 'warn') as 'ok' | 'muted' | 'warn';
  const label = (s: I['status']) => ({ ISSUED: t('Unpaid', 'غير مدفوعة'), PAID: t('Paid', 'مدفوعة'), VOID: t('Void', 'ملغاة') })[s];

  async function create(e: React.FormEvent) {
    e.preventDefault(); if (!form) return; setBusy(true);
    const r = await api('/api/accounting/invoices', { body: { companyId: form.companyId, from: form.from, to: form.to, vatPercent: form.vat, note: form.note } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Invoice created', 'تم إنشاء الفاتورة')); router.push(`/erp/invoices/${r.data.id}`);
  }
  async function pay(i: I) {
    const ref = await prompt({ title: `${t('Mark as paid', 'تسجيل كمدفوعة')} · ${invNo(i.number)}`, label: t('Payment reference (optional)', 'مرجع الدفع (اختياري)'), optional: true, note: `${i.company} · ${money(i.total)} SAR` });
    if (ref === null) return;
    const r = await api('/api/accounting/invoices', { method: 'PATCH', body: { id: i.id, action: 'PAY', ref } });
    r.ok ? (toast(t('Marked as paid', 'تم التسجيل كمدفوعة')), load()) : toast(r.data.error, 'bad');
  }
  async function voidInv(i: I) {
    const reason = await prompt({ title: `${t('Void invoice', 'إلغاء الفاتورة')} · ${invNo(i.number)}`, label: t('Reason', 'السبب') });
    if (!reason) return;
    const r = await api('/api/accounting/invoices', { method: 'PATCH', body: { id: i.id, action: 'VOID', reason } });
    r.ok ? (toast(t('Invoice voided', 'تم إلغاء الفاتورة')), load()) : toast(r.data.error, 'bad');
  }

  const cols: Col<I>[] = [
    { header: t('Invoice', 'الفاتورة'), primary: true, cell: (i) => <Link className="font-mono font-bold text-brand underline-offset-2 hover:underline" dir="ltr" href={`/erp/invoices/${i.id}`}>{invNo(i.number)}</Link> },
    { header: t('Company', 'الشركة'), cell: (i) => <span className="font-semibold">{i.company}</span> },
    { header: t('Period', 'الفترة'), cell: (i) => <span className="whitespace-nowrap text-ink/70" dir="ltr">{i.from} → {i.to}</span> },
    { header: t('Subtotal', 'المجموع'), hideOnMobile: true, end: true, cell: (i) => <span className="tabular-nums">{money(i.subtotal)}</span> },
    { header: t('VAT', 'الضريبة'), hideOnMobile: true, end: true, cell: (i) => <span className="tabular-nums">{money(i.vatAmount)}</span> },
    { header: t('Total (SAR)', 'الإجمالي (ريال)'), end: true, cell: (i) => <b className={`tabular-nums ${i.status === 'VOID' ? 'text-ink/40 line-through' : ''}`}>{money(i.total)}</b> },
    { header: t('Status', 'الحالة'), cell: (i) => <Badge tone={tone(i.status)}>{label(i.status)}</Badge> },
    { header: '', actions: true, cell: (i) => (<>
      <Link className="btn-ghost btn-sm" href={`/erp/invoices/${i.id}`}><Eye size={13} />{t('View', 'عرض')}</Link>
      {i.status === 'ISSUED' && <button className="btn btn-sm" onClick={() => pay(i)}><CheckCircle2 size={13} />{t('Mark paid', 'تسجيل الدفع')}</button>}
      {i.status === 'ISSUED' && <button className="btn-danger btn-sm" onClick={() => voidInv(i)}><Ban size={13} />{t('Void', 'إلغاء')}</button>}
    </>) }
  ];
  void d;

  return (
    <>
      <PageHeader title={t('Invoices', 'الفواتير')} subtitle={t('Bill client companies for what their guests spent.', 'فوترة الشركات العميلة بقيمة ما أنفقه ضيوفها.')}
        actions={<button className="btn" onClick={() => { const today = riyadhToday(); setForm({ companyId: '', from: `${today.slice(0, 8)}01`, to: today, vat: '15', note: '' }); }}><FilePlus2 size={16} />{t('New invoice', 'فاتورة جديدة')}</button>} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={t('To collect', 'للتحصيل')} value={rows ? money(sum('ISSUED')) : null} unit="SAR" tone="warn" hint={rows && `${rows.filter((i) => i.status === 'ISSUED').length} ${t('unpaid invoices', 'فاتورة غير مدفوعة')}`} />
        <Stat label={t('Collected', 'تم تحصيله')} value={rows ? money(sum('PAID')) : null} unit="SAR" tone="ok" />
        <Stat label={t('Invoices', 'الفواتير')} value={rows ? rows.filter((i) => i.status !== 'VOID').length : null} />
      </div>
      <div className="card !p-0">
        <div className="flex flex-wrap gap-2 border-b border-ink/10 p-4">
          {(['ALL', 'ISSUED', 'PAID', 'VOID'] as const).map((s) => <button key={s} className={`btn-sm ${tab === s ? 'btn' : 'btn-ghost'}`} onClick={() => setTab(s)}>{s === 'ALL' ? t('All', 'الكل') : label(s)}</button>)}
        </div>
        <DataTable rows={shown} cols={cols} rowKey={(i) => i.id} rowClass={(i) => (i.status === 'VOID' ? 'opacity-60' : '')} empty={t('No invoices yet. Create one from a company statement or with “New invoice”.', 'لا توجد فواتير. أنشئ واحدة من كشف شركة أو من "فاتورة جديدة".')} />
      </div>

      {form && (
        <Modal title={t('New invoice', 'فاتورة جديدة')} onClose={() => setForm(null)}>
          <form onSubmit={create} className="space-y-3">
            <Field label={t('Company', 'الشركة')}><select className="input" required value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}><option value="" disabled>{t('Select a company…', 'اختر شركة…')}</option>{cos.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('From', 'من')}><input type="date" className="input" required value={form.from} max={form.to} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field>
              <Field label={t('To', 'إلى')}><input type="date" className="input" required value={form.to} min={form.from} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
            </div>
            <Field label={t('VAT %', 'نسبة الضريبة %')}><input className="input" inputMode="decimal" required value={form.vat} onChange={(e) => setForm({ ...form, vat: e.target.value })} /></Field>
            {preview && (
              <div className="space-y-1 rounded-xl bg-ink/[.04] p-3 text-sm">
                {preview.loading ? <div className="text-ink/50">{t('Calculating preview…', 'جارٍ حساب المعاينة…')}</div>
                  : preview.total <= 0 ? <div className="text-warn">{t('No billable purchases in this period.', 'لا توجد مشتريات قابلة للفوترة في هذه الفترة.')}</div>
                  : (() => {
                    const vatPct = Number(form.vat) || 0;
                    const vatAmt = Math.round(preview.total * vatPct) / 100;
                    const grand = preview.total + vatAmt;
                    return (<>
                      <div className="flex justify-between text-ink/70"><span>{t('Purchases', 'المشتريات')}</span><span className="tabular-nums">{preview.purchases}</span></div>
                      <div className="flex justify-between"><span>{t('Subtotal', 'المجموع')}</span><span className="tabular-nums">{money(preview.total)} SAR</span></div>
                      <div className="flex justify-between text-ink/70"><span>{t('VAT', 'الضريبة')} {vatPct}%</span><span className="tabular-nums">{money(vatAmt)} SAR</span></div>
                      <div className="flex justify-between border-t border-ink/10 pt-1 font-bold"><span>{t('Total', 'الإجمالي')}</span><span className="tabular-nums">{money(grand)} SAR</span></div>
                    </>);
                  })()}
              </div>
            )}
            <p className="text-xs text-ink/50">{t('15% is the standard Saudi VAT rate. Confirm the correct treatment of prepaid credit with your accountant.', '15% هي النسبة القياسية في السعودية. تأكد من المعالجة الضريبية الصحيحة مع محاسبك.')}</p>
            <Field label={t('Note (optional)', 'ملاحظة (اختياري)')}><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setForm(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Create invoice', 'إنشاء الفاتورة')}</BusyButton></div>
          </form>
        </Modal>
      )}
    </>
  );
}
