'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DateRange } from '@/components/DateRange';
import { PageHeader, Skeleton, Stat } from '@/components/ui';
import { api, getCached, money, riyadhToday, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type O = {
  passesIssued: number; issued: number; consumed: number; purchases: number; reversed: number; voided: number;
  unspentCredit: number; pausedCredit: number; owedToRestaurants: number; paidOut: number; unbilled: number;
  receivables: number; receivablesCount: number; invoiced: number; byMonth: boolean;
  points: { label: string; value: number; purchases: number }[];
  topRestaurants: { name: string; net: number; purchases: number }[];
  topCompanies: { name: string; net: number; purchases: number }[];
};

function Bars({ points, t }: { points: O['points']; t: (a: string, b: string) => string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  if (!points.length) return <p className="py-10 text-center text-sm text-ink/50">{t('No purchases in this period.', 'لا توجد مشتريات في هذه الفترة.')}</p>;
  return (
    <div>
      <div className="flex h-44 items-end gap-0.5" role="img" aria-label={t('Spending per day', 'الإنفاق يومياً')}>
        {points.map((p) => <div key={p.label} className="flex h-full flex-1 items-end" title={`${p.label}: ${money(p.value)} SAR · ${p.purchases} ${t('purchases', 'عملية')}`}><div className="bar w-full rounded-t bg-brand/80 transition hover:bg-brand" style={{ height: `${p.value > 0 ? Math.max(3, (p.value / max) * 100) : 0}%` }} /></div>)}
      </div>
      {/* Follows the bars' direction (right to left in Arabic); only each date itself is kept left to right. */}
      <div className="mt-1 flex justify-between text-xs text-ink/50"><span dir="ltr">{points[0].label}</span><span dir="ltr">{points[points.length - 1].label}</span></div>
    </div>
  );
}

function Top({ title, rows, empty }: { title: string; rows: O['topRestaurants'] | null; empty: string }) {
  const max = Math.max(1, ...(rows ?? []).map((r) => r.net));
  return (
    <div className="card space-y-3"><h3 className="font-bold">{title}</h3>
      {rows === null ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />) : rows.length === 0 ? <p className="text-sm text-ink/50">{empty}</p> : rows.map((r) => (
        <div key={r.name}><div className="flex justify-between text-sm"><span className="font-medium">{r.name}</span><span className="tabular-nums"><b>{money(r.net)}</b> <span className="text-ink/50">· {r.purchases}</span></span></div>
          <div className="mt-1 h-1.5 rounded bg-ink/10"><div className="h-full rounded bg-accent" style={{ width: `${(r.net / max) * 100}%` }} /></div></div>))}
    </div>
  );
}

export default function Overview() {
  const { t } = useLang();
  const today = riyadhToday();
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const url = `/api/accounting/overview?from=${range.from}&to=${range.to}`;
  const [o, setO] = useState<O | null>(() => getCached<O>(url));
  const [err, setErr] = useState<'load' | 'network' | string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (showSkeleton = false) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const cached = getCached<O>(url);
    if (cached) setO(cached);
    else if (showSkeleton) setO(null);
    setErr(null);
    try {
      const r = await api<O & { error?: string }>(url, { signal: ac.signal });
      if (ac.signal.aborted) return;
      if (r.ok) setO(r.data);
      else setErr(r.data?.error ?? 'load');
    } catch (e: any) {
      if (e?.name === 'AbortError' || ac.signal.aborted) return;
      setErr('network');
    }
  }, [url]);

  useEffect(() => {
    void load(true);
    return () => abortRef.current?.abort();
  }, [load]);
  useRefetchOnFocus(() => { void load(false); });
  useLive(() => { void load(false); });
  const v = (n: number | undefined) => (o && n !== undefined ? money(n) : null);
  const unspentHint = o
    ? (o.pausedCredit > 0
      ? t(`Includes ${money(o.pausedCredit)} SAR paused`, `يشمل ${money(o.pausedCredit)} ريال من البطاقات الموقوفة`)
      : t('Liability to guests', 'التزام تجاه الضيوف'))
    : t('Liability to guests', 'التزام تجاه الضيوف');

  return (
    <>
      <PageHeader title={t('Accounting overview', 'نظرة عامة محاسبية')} subtitle={t('Credit issued, purchases made, what is owed and what is still to collect.', 'الرصيد المُصدر والمشتريات والمستحقات والمبالغ المتبقية للتحصيل.')} />
      <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />

      {err && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-bad/20 bg-bad/5 px-4 py-3 text-sm text-bad">
          <span>{err === 'load' ? t('Could not load overview data.', 'تعذر تحميل بيانات النظرة العامة.') : err === 'network' ? t('Connection error while loading overview data.', 'خطأ في الاتصال أثناء تحميل بيانات النظرة العامة.') : err}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void load(true)}><RefreshCw size={14} />{t('Retry', 'إعادة المحاولة')}</button>
        </div>
      )}

      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-ink/50">{t('In this period', 'في هذه الفترة')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t('Credit issued', 'رصيد مُصدر')} value={v(o?.issued)} unit="SAR" hint={o && `${o.passesIssued} ${t('new coupons', 'قسيمة جديدة')}`} />
          <Stat label={t('Purchases (net)', 'المشتريات (صافي)')} value={v(o?.consumed)} unit="SAR" hint={o && `${o.purchases} ${t('purchases', 'عملية')}${o.reversed ? ` · ${money(o.reversed)} ${t('cancelled', 'ملغاة')}` : ''}`} tone="ok" />
          <Stat label={t('Expired / cancelled credit', 'رصيد منتهٍ / ملغى')} value={v(o?.voided)} unit="SAR" hint={t('Never consumed', 'لم يُستهلك')} />
          <Stat label={t('Paid to partners', 'مدفوع للشركاء')} value={v(o?.paidOut)} unit="SAR" />
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-ink/50">{t('Right now', 'الآن')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t('Unspent guest credit', 'رصيد ضيوف غير مستخدم')} value={v(o?.unspentCredit)} unit="SAR" hint={unspentHint} />
          <Stat label={t('Not yet invoiced', 'لم تُفوتر بعد')} value={v(o?.unbilled)} unit="SAR" />
          <Stat label={t('Owed to partners', 'مستحق للشركاء')} value={v(o?.owedToRestaurants)} unit="SAR" tone="warn" />
          <Stat label={t('Invoices to collect', 'فواتير للتحصيل')} value={v(o?.receivables)} unit="SAR" hint={o && `${o.receivablesCount} ${t('unpaid', 'غير مدفوعة')}`} tone="warn" />
          <Stat label={t('Invoiced in period', 'مفوتر في الفترة')} value={v(o?.invoiced)} unit="SAR" />
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold">{o?.byMonth ? t('Spending per month', 'الإنفاق شهرياً') : t('Spending per day', 'الإنفاق يومياً')} <span className="text-sm font-medium text-ink/50">(SAR)</span></h2>
        {o ? <Bars points={o.points} t={t} /> : <Skeleton className="h-48" />}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Top title={t('Top partners', 'أعلى الشركاء')} rows={o?.topRestaurants ?? null} empty={t('No data yet.', 'لا توجد بيانات.')} />
        <Top title={t('Top companies', 'أعلى الشركات')} rows={o?.topCompanies ?? null} empty={t('No data yet.', 'لا توجد بيانات.')} />
      </div>
    </>
  );
}
