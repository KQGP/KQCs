'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DateRange } from '@/components/DateRange';
import { PageHeader, Skeleton, Stat } from '@/components/ui';
import { api, getCached, money, riyadhToday, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type Totals = {
  issued: number;
  consumed: number;
  unspentCredit: number;
  owedToRestaurants: number;
};

export default function MealTotals() {
  const { t } = useLang();
  const today = riyadhToday();
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const url = `/api/accounting/overview?from=${range.from}&to=${range.to}`;
  const [totals, setTotals] = useState<Totals | null>(() => getCached<any>(url));
  const [error, setError] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (showSkeleton = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const cached = getCached<any>(url);
    if (cached) setTotals(cached);
    else if (showSkeleton) setTotals(null);
    setError(false);
    try {
      const response = await api<any>(url, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.ok) setTotals(response.data);
      else setError(true);
    } catch (e: any) {
      if (e?.name !== 'AbortError' && !controller.signal.aborted) setError(true);
    }
  }, [url]);

  useEffect(() => {
    void load(true);
    return () => abortRef.current?.abort();
  }, [load]);
  useRefetchOnFocus(() => { void load(false); });
  useLive(() => { void load(false); });

  return <>
    <PageHeader title={t('Meal totals', 'إجماليات الوجبات')} subtitle={t('A simple view of meal activity. Official accounting stays in your ERP.', 'ملخص بسيط لنشاط الوجبات. المحاسبة الرسمية تبقى في نظام ERP.')}
    />
    <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-bad/20 bg-bad/5 px-4 py-3 text-sm text-bad">
      <span>{t('Could not load meal totals.', 'تعذر تحميل إجماليات الوجبات.')}</span>
      <button type="button" className="btn-ghost btn-sm" onClick={() => void load(true)}><RefreshCw size={14} />{t('Retry', 'إعادة المحاولة')}</button>
    </div>}
    <section className="grid gap-3 sm:grid-cols-2">
      <Stat label={t('Meal consumption', 'استهلاك الوجبات')} value={totals ? money(totals.consumed) : null} unit="SAR" tone="ok" />
      <Stat label={t('Coupon credit issued', 'رصيد القسائم المصدر')} value={totals ? money(totals.issued) : null} unit="SAR" />
      <Stat label={t('Outstanding to partners', 'المستحق للشركاء')} value={totals ? money(totals.owedToRestaurants) : null} unit="SAR" tone="warn" />
      <Stat label={t('Unused guest credit', 'رصيد الضيوف غير المستخدم')} value={totals ? money(totals.unspentCredit) : null} unit="SAR" />
    </section>
    {!totals && !error && <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-24" />)}</div>}
  </>;
}
