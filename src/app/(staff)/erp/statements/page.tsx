'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, FilePlus2, Printer } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DateRange } from '@/components/DateRange';
import { Letterhead, Meta, type Issuer } from '@/components/Doc';
import { DataTable, type Col } from '@/components/DataTable';
import { BusyButton, Field, Modal, PageHeader, Skeleton, useUI } from '@/components/ui';
import { api, getCached, money, payNo, riyadhToday } from '@/lib/client';

type Line = { id: string; at: string; guest: string; room: string; restaurant: string; kind: string; amount: string };
type St = { kind: 'company' | 'restaurant'; entity: { name: string; sub: string }; from: string; to: string; issuer: Issuer; lines: Line[]; total: string; purchases: number; extras: any };

export default function Statements() {
  const { t, lang } = useLang();
  const { toast } = useUI();
  const router = useRouter();
  const today = riyadhToday();
  const [kind, setKind] = useState<'company' | 'restaurant'>('company');
  const [id, setId] = useState('');
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const optsUrl = kind === 'company' ? '/api/companies?lite=1' : '/api/accounting/restaurants?lite=1';
  const [opts, setOpts] = useState<{ id: string; name: string }[] | null>(() => getCached(optsUrl));
  const [st, setSt] = useState<St | null>(null);
  const [loading, setLoading] = useState(false);
  const [inv, setInv] = useState<{ vat: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOpts(getCached(optsUrl));
    setId('');
    setSt(null);
    api(optsUrl).then((r) => r.ok && setOpts(r.data));
  }, [optsUrl]);
  const qs = `kind=${kind}&id=${id}&from=${range.from}&to=${range.to}`;
  useEffect(() => {
    if (!id) return setSt(null);
    const ac = new AbortController();
    const url = `/api/accounting/statement?${qs}`;
    const cached = getCached<St>(url);
    if (cached) setSt(cached);
    setLoading(!cached);
    api<St>(url, { signal: ac.signal })
      .then((r) => { if (ac.signal.aborted) return; setLoading(false); if (r.ok) setSt(r.data); else toast((r.data as any).error, 'bad'); })
      .catch(() => { if (!ac.signal.aborted) setLoading(false); });
    return () => ac.abort();
  }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault(); if (!inv) return; setBusy(true);
    const r = await api('/api/accounting/invoices', { body: { companyId: id, from: range.from, to: range.to, vatPercent: inv.vat, note: inv.note } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Invoice created', 'تم إنشاء الفاتورة')); router.push(`/erp/invoices/${r.data.id}`);
  }

  const cols: Col<Line>[] = [
    { header: t('Date', 'التاريخ'), cell: (l) => <span className="whitespace-nowrap">{new Date(l.at).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB')}</span> },
    { header: t('Guest', 'الضيف'), primary: true, cell: (l) => <span><b>{l.guest}</b> <span className="text-ink/50">· {l.room}</span></span> },
    { header: t('Partner', 'الشريك'), cell: (l) => l.restaurant },
    { header: t('Type', 'النوع'), hideOnMobile: true, cell: (l) => (l.kind === 'Purchase' ? t('Purchase', 'عملية شراء') : t('Cancellation', 'إلغاء')) },
    { header: t('Amount (SAR)', 'المبلغ (ريال)'), end: true, cell: (l) => <b className="tabular-nums">{money(l.amount)}</b> }
  ];

  return (
    <>
      <PageHeader title={t('Statements', 'كشوف الحساب')} subtitle={t('A statement of purchases for a company (to invoice) or a partner (to pay).', 'كشف بالمشتريات لشركة (للفوترة) أو لشريك (للدفع).')}
        actions={st && (<>
          <a className="btn-ghost" href={`/api/accounting/statement?${qs}&format=csv`}><Download size={16} />CSV</a>
          <button className="btn-ghost" onClick={() => window.print()}><Printer size={16} />PDF</button>
          {st.kind === 'company' && Number(st.total) > 0 && <button className="btn" onClick={() => setInv({ vat: '15', note: '' })}><FilePlus2 size={16} />{t('Create invoice', 'إنشاء فاتورة')}</button>}
        </>)} />
      <div className="no-print space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="inline-flex rounded-xl bg-ink/5 p-1">{(['company', 'restaurant'] as const).map((k) => <button key={k} onClick={() => setKind(k)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${kind === k ? 'bg-white shadow-sm' : 'text-ink/60'}`}>{k === 'company' ? t('Company', 'شركة') : t('Partner', 'شريك')}</button>)}</div>
          <div className="min-w-[14rem] flex-1 sm:max-w-xs">
            <select className="input" aria-label="Select" disabled={opts === null} value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">{opts === null ? t('Loading…', 'جارٍ التحميل…') : kind === 'company' ? t('Select a company…', 'اختر شركة…') : t('Select a partner…', 'اختر شريكاً…')}</option>
              {opts?.map((o) => <option key={o.id} value={o.id}>{o.name}{(o as { archived?: boolean }).archived ? ` (${t('archived', 'مؤرشف')})` : ''}</option>)}
            </select>
          </div>
        </div>
        <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      </div>

      {!id && <div className="card py-12 text-center text-sm text-ink/50">{kind === 'company' ? t('Select a company to see its statement.', 'اختر شركة لعرض كشفها.') : t('Select a partner to see its statement.', 'اختر شريكاً لعرض كشفه.')}</div>}
      {id && (loading || !st) && <div className="card space-y-3"><Skeleton className="h-12" /><Skeleton className="h-24" />{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>}

      {id && st && !loading && (
        <article className="doc card space-y-5 !p-6 sm:!p-8">
          <Letterhead issuer={st.issuer} title={st.kind === 'company' ? t('Company statement', 'كشف حساب شركة') : t('Partner statement', 'كشف حساب شريك')} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Meta label={st.kind === 'company' ? t('Company', 'الشركة') : t('Partner', 'الشريك')}>{st.entity.name}{st.entity.sub && <span className="block text-xs font-normal text-ink/60">{st.entity.sub}</span>}</Meta>
            <Meta label={t('Period', 'الفترة')}><span dir="ltr">{st.from} → {st.to}</span></Meta>
            <Meta label={t('Purchases', 'المشتريات')}>{st.purchases}</Meta>
          </div>

          {st.kind === 'company' ? (
            <div className="grid gap-3 rounded-xl bg-ink/[.04] p-4 text-sm sm:grid-cols-4">
              <Meta label={t('Coupons issued', 'قسائم صادرة')}>{st.extras.passesIssued}</Meta>
              <Meta label={t('Credit issued', 'رصيد مُصدر')}>{money(st.extras.creditIssued)} SAR</Meta>
              <Meta label={t('Expired / cancelled', 'منتهٍ / ملغى')}>{money(st.extras.expiredOrVoided)} SAR</Meta>
              <Meta label={t('Unspent now', 'غير مستخدم الآن')}>{money(st.extras.unspentNow)} SAR</Meta>
            </div>
          ) : (
            <div className="grid gap-3 rounded-xl bg-ink/[.04] p-4 text-sm sm:grid-cols-4">
              <Meta label={t('Owed at start', 'المستحق في البداية')}>{money(st.extras.opening)} SAR</Meta>
              <Meta label={t('Purchases in period', 'مشتريات الفترة')}>+ {money(st.total)} SAR</Meta>
              <Meta label={t('Paid in period', 'مدفوع في الفترة')}>− {money(st.extras.paidInPeriod)} SAR</Meta>
              <Meta label={t('Owed at end', 'المستحق في النهاية')}><b className="text-base">{money(st.extras.closing)} SAR</b></Meta>
            </div>
          )}

          <DataTable rows={st.lines} cols={cols} rowKey={(l) => l.id} empty={t('No purchases in this period.', 'لا توجد مشتريات في هذه الفترة.')} />
          <div className="flex justify-end border-t-2 border-ink pt-3 text-lg"><span className="me-6 font-semibold">{t('Total', 'الإجمالي')}</span><b className="tabular-nums">{money(st.total)} SAR</b></div>

          {st.kind === 'restaurant' && st.extras.payouts.length > 0 && (
            <div><h3 className="mb-2 font-bold">{t('Payments made in this period', 'الدفعات في هذه الفترة')}</h3>
              <table className="tbl"><tbody>{st.extras.payouts.map((p: any) => <tr key={p.id}><td className="font-mono" dir="ltr">{payNo(p.number)}</td><td>{new Date(p.at).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB')}</td><td className="text-ink/60">{p.note ?? ''}</td><td className="text-end font-bold tabular-nums">{money(p.amount)}</td></tr>)}</tbody></table></div>
          )}
          <p className="text-xs text-ink/50">{t('Prepared', 'أُعد في')} {new Date().toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB')}. {t('Purchases cancelled in the same period are left out; cancellations of earlier purchases appear as negative lines.', 'المشتريات الملغاة في نفس الفترة غير مدرجة، وإلغاء مشتريات سابقة يظهر بسالب.')}</p>
        </article>
      )}

      {inv && st && (
        <Modal title={t('Create invoice', 'إنشاء فاتورة')} onClose={() => setInv(null)}>
          <form onSubmit={createInvoice} className="space-y-3">
            <p className="text-sm text-ink/70">{st.entity.name} · <span dir="ltr">{st.from} → {st.to}</span> · <b>{money(st.total)} SAR</b></p>
            <Field label={t('VAT %', 'نسبة الضريبة %')}><input className="input" inputMode="decimal" required value={inv.vat} onChange={(e) => setInv({ ...inv, vat: e.target.value })} /></Field>
            <p className="text-xs text-ink/50">{t('15% is the standard Saudi VAT rate. Confirm the correct treatment of prepaid credit with your accountant.', '15% هي النسبة القياسية في السعودية. تأكد من المعالجة الضريبية الصحيحة مع محاسبك.')}</p>
            <Field label={t('Note (optional)', 'ملاحظة (اختياري)')}><input className="input" value={inv.note} onChange={(e) => setInv({ ...inv, note: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setInv(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Create invoice', 'إنشاء الفاتورة')}</BusyButton></div>
          </form>
        </Modal>
      )}
    </>
  );
}
