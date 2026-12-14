'use client';
import { useLang } from './Lang';
import { addDays, riyadhToday } from '@/lib/client';

/** Quick presets plus exact dates. Dates are Riyadh calendar days (YYYY-MM-DD). */
export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { t } = useLang();
  const today = riyadhToday();
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const presets: [string, string, string, string][] = [
    [t('Today', 'اليوم'), today, today, 'today'],
    [t('7 days', '7 أيام'), addDays(today, -6), today, '7'],
    [t('30 days', '30 يوماً'), addDays(today, -29), today, '30'],
    [t('This month', 'هذا الشهر'), `${today.slice(0, 8)}01`, today, 'month'],
    [t('Last month', 'الشهر الماضي'), iso(new Date(Date.UTC(y, m - 2, 1))), iso(new Date(Date.UTC(y, m - 1, 0))), 'last']
  ];
  return (
    <div className="no-print flex flex-wrap items-end gap-2">
      <div className="flex flex-wrap gap-1.5">
        {presets.map(([label, f, tt, k]) => <button key={k} onClick={() => onChange(f, tt)} className={`btn-sm ${from === f && to === tt ? 'btn' : 'btn-ghost'}`}>{label}</button>)}
      </div>
      <div className="flex items-center gap-1.5">
        <input type="date" aria-label={t('From', 'من')} className="input !w-auto !py-1.5" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} />
        <span className="text-ink/40">→</span>
        <input type="date" aria-label={t('To', 'إلى')} className="input !w-auto !py-1.5" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} />
      </div>
    </div>
  );
}
