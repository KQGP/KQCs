'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, RefreshCw, Search } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { DateRange } from '@/components/DateRange';
import { Badge, PageHeader, Stat } from '@/components/ui';
import { api, getCached, money, riyadhToday, setCached, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';
import { cardLabel } from '@/lib/card-no';

type Opt = { id: string; name: string };
type Row = { id: string; at: string; type: string; status: string; amount: string; guest: string; room: string; cardNo: number; company: string; restaurant: string; actor: string; note: string; reversed: boolean };
type Res = { rows: Row[]; count: number; page: number; pages: number; totals: { issued: number; consumed: number; reversed: number; voided: number }; restaurants?: Opt[]; companies?: Opt[] };

export default function Ledger() {
  const { t, lang } = useLang();
  const today = riyadhToday();
  const [f, setF] = useState({ from: today, to: today, type: 'ALL', status: 'ALL', restaurantId: '', companyId: '', q: '', page: 1 });
  const qs = (extra = '') => `from=${f.from}&to=${f.to}&type=${f.type}&status=${f.status}&restaurantId=${f.restaurantId}&companyId=${f.companyId}&q=${encodeURIComponent(f.q)}${extra}`;
  const reqUrl = `/api/accounting/ledger?${qs(`&page=${f.page}`)}`;
  const [res, setRes] = useState<Res | null>(() => getCached<Res>(reqUrl));
  const [rests, setRests] = useState<Opt[]>(() => getCached<Opt[]>('/api/accounting/restaurants?lite=1') ?? []);
  const [cos, setCos] = useState<Opt[]>(() => getCached<Opt[]>('/api/companies?lite=1') ?? []);
  const [err, setErr] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadedFiltersRef = useRef(rests.length > 0 && cos.length > 0);
  const abortRef = useRef<AbortController | null>(null);
  const firstRef = useRef(true);

  const load = useCallback(async (url: string, withFilters: boolean, quiet = false) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setErr(false);
    if (!quiet) setLoading(true); // a live refresh updates without dimming the page
    try {
      const fetchUrl = withFilters ? `${url}&filters=1` : url;
      const r = await api<Res>(fetchUrl, { signal: ac.signal, noCache: withFilters });
      if (ac.signal.aborted) return;
      if (r.ok) {
        const { restaurants, companies, ...pageData } = r.data;
        setRes(pageData);
        setCached(url, pageData);
        if (restaurants) { setRests(restaurants); setCached('/api/accounting/restaurants?lite=1', restaurants); }
        if (companies) { setCos(companies); setCached('/api/companies?lite=1', companies); }
        if (restaurants || companies) loadedFiltersRef.current = true;
      } else {
        setErr(true);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError' || ac.signal.aborted) return;
      setErr(true);
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const cached = getCached<Res>(reqUrl);
    if (cached) setRes(cached);
    const delay = !firstRef.current && f.q ? 250 : 0;
    firstRef.current = false;
    const withFilters = !loadedFiltersRef.current;
    if (delay > 0) {
      const h = setTimeout(() => { void load(reqUrl, withFilters); }, delay);
      return () => clearTimeout(h);
    }
    void load(reqUrl, withFilters);
    return () => abortRef.current?.abort();
  }, [reqUrl, f.q, load]);

  useRefetchOnFocus(() => { void load(reqUrl, false); });
  useLive(() => { void load(reqUrl, false, true); });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, page: 1, ...p }));

  const typeLabel = (x: string) => ({ ISSUANCE: t('Credit issued', 'رصيد مُصدر'), REDEMPTION: t('Purchase', 'عملية شراء'), REVERSAL: t('Cancellation', 'إلغاء'), EXPIRY_VOID: t('Expired / cancelled', 'منتهٍ / ملغى') } as Record<string, string>)[x] ?? x;
  const tone = (x: string) => (x === 'ISSUANCE' ? 'ok' : x === 'REDEMPTION' ? 'brand' : x === 'REVERSAL' ? 'warn' : 'muted') as 'ok' | 'brand' | 'warn' | 'muted';
  const cols: Col<Row>[] = [
    { header: t('Date', 'التاريخ'), cell: (r) => <span className="whitespace-nowrap text-ink/70">{new Date(r.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span> },
    { header: t('Type', 'النوع'), cell: (r) => <span className="inline-flex flex-wrap items-center gap-1"><Badge tone={tone(r.type)}>{typeLabel(r.type)}</Badge>{r.status === 'DECLINED' && <Badge tone="bad">{t('Declined', 'مرفوض')}</Badge>}{r.reversed && <Badge tone="warn">{t('Cancelled', 'ملغاة')}</Badge>}</span> },
    { header: t('Guest', 'الضيف'), primary: true, cell: (r) => <span><b>{r.guest}</b> <span className="text-ink/50">· {r.room} · <bdi>{cardLabel(r.cardNo)}</bdi></span></span> },
    { header: t('Company', 'الشركة'), hideOnMobile: true, cell: (r) => r.company },
    { header: t('Partner', 'الشريك'), cell: (r) => r.restaurant || '—' },
    { header: t('By', 'بواسطة'), hideOnMobile: true, cell: (r) => <span className="text-ink/60">{r.actor || '—'}</span> },
    { header: t('Amount (SAR)', 'المبلغ (ريال)'), end: true, cell: (r) => <b className={`tabular-nums ${r.status === 'DECLINED' || r.reversed ? 'text-ink/40 line-through' : ''}`}>{r.type === 'REVERSAL' ? '−' : ''}{money(r.amount)}</b> }
  ];

  return (
    <>
      <PageHeader title={t('Transactions', 'العمليات')} subtitle={t('Every credit issued, purchase, cancellation and expiry. Filter, search and export.', 'كل رصيد مُصدر وعملية شراء وإلغاء وانتهاء. فلترة وبحث وتصدير.')} actions={<a className="btn-ghost" href={`/api/accounting/ledger?${qs('&format=csv')}`}><Download size={16} />CSV</a>} />
      <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      <div className="no-print grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <select className="input" aria-label="Type" value={f.type} onChange={(e) => set({ type: e.target.value })}>
          <option value="ALL">{t('All types', 'كل الأنواع')}</option>{['ISSUANCE', 'REDEMPTION', 'REVERSAL', 'EXPIRY_VOID'].map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
        </select>
        <select className="input" aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="ALL">{t('Approved + declined', 'المقبولة والمرفوضة')}</option><option value="APPROVED">{t('Approved only', 'المقبولة فقط')}</option><option value="DECLINED">{t('Declined only', 'المرفوضة فقط')}</option>
        </select>
        <select className="input" aria-label="Partner" value={f.restaurantId} onChange={(e) => set({ restaurantId: e.target.value })}><option value="">{t('All partners', 'كل الشركاء')}</option>{rests.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <select className="input" aria-label="Company" value={f.companyId} onChange={(e) => set({ companyId: e.target.value })}><option value="">{t('All companies', 'كل الشركات')}</option>{cos.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <div className="relative"><Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/40" /><input className="input !ps-9" placeholder={t('Guest or ID', 'الضيف أو الهوية')} value={f.q} onChange={(e) => set({ q: e.target.value })} /></div>
      </div>
      {err && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-bad/20 bg-bad/5 px-4 py-3 text-sm text-bad">
          <span>{t('Could not load ledger data.', 'تعذر تحميل بيانات دفتر العمليات.')}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void load(reqUrl, !loadedFiltersRef.current)}><RefreshCw size={14} />{t('Retry', 'إعادة المحاولة')}</button>
        </div>
      )}
      <div className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-4 transition-opacity ${loading && res ? 'opacity-70' : ''}`}>
        <Stat label={t('Credit issued', 'رصيد مُصدر')} value={res ? money(res.totals.issued) : null} unit="SAR" />
        <Stat label={t('Purchases (net)', 'المشتريات (صافي)')} value={res ? money(res.totals.consumed) : null} unit="SAR" tone="ok" />
        <Stat label={t('Cancelled purchases', 'مشتريات ملغاة')} value={res ? money(res.totals.reversed) : null} unit="SAR" />
        <Stat label={t('Expired / cancelled credit', 'رصيد منتهٍ / ملغى')} value={res ? money(res.totals.voided) : null} unit="SAR" />
      </div>
      <div className={`card !p-0 transition-opacity ${loading && res ? 'opacity-70' : ''}`}>
        <DataTable rows={res?.rows ?? null} cols={cols} rowKey={(r) => r.id} empty={t('No records match these filters.', 'لا توجد سجلات مطابقة.')} />
        <div className="flex items-center justify-between border-t border-ink/10 p-3 text-sm">
          <span className="text-ink/60">{res ? `${res.count} ${t('records', 'سجل')}` : '…'}</span>
          <div className="flex items-center gap-2">
            <button className="btn-ghost btn-sm" disabled={!res || f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })} aria-label="Previous"><ChevronLeft size={14} className="rtl:rotate-180" /></button>
            <span className="tabular-nums">{res ? `${res.page} / ${res.pages}` : '– / –'}</span>
            <button className="btn-ghost btn-sm" disabled={!res || f.page >= res.pages} onClick={() => setF({ ...f, page: f.page + 1 })} aria-label="Next"><ChevronRight size={14} className="rtl:rotate-180" /></button>
          </div>
        </div>
      </div>
    </>
  );
}
