'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { DateRange } from '@/components/DateRange';
import { Badge, PageHeader } from '@/components/ui';
import { api, getCached, riyadhToday } from '@/lib/client';
import { useLive } from '@/lib/live';

type L = { id: string; at: string; actor: string; role: string; action: string; target: string | null; details: Record<string, unknown> | null };
type AuditRes = { rows: L[]; count: number; page: number; pages: number };

export default function Audit() {
  const { t, lang } = useLang();
  const today = riyadhToday();
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const url = `/api/admin/audit?from=${range.from}&to=${range.to}&q=${encodeURIComponent(q)}&page=${page}`;
  const [res, setRes] = useState<AuditRes | null>(() => getCached<AuditRes>(url));
  const firstRef = useRef(true);
  const [live, setLive] = useState(0);
  useLive(() => setLive((n) => n + 1));

  useEffect(() => {
    const cached = getCached<AuditRes>(url);
    if (cached) setRes(cached);
    const ac = new AbortController();
    const run = async () => {
      try {
        const r = await api<AuditRes>(url, { signal: ac.signal });
        if (!ac.signal.aborted && r.ok) setRes(r.data);
      } catch { /* aborted */ }
    };
    const delay = firstRef.current || !q ? 0 : 250;
    firstRef.current = false;
    if (delay > 0) {
      const h = setTimeout(() => { void run(); }, delay);
      return () => { clearTimeout(h); ac.abort(); };
    }
    void run();
    return () => ac.abort();
  }, [url, q, live]);

  const tone = (a: string) => (/cancel|stop|disable|delete|reverse|void/.test(a) ? 'bad' : /settlement|topup|issue|paid|resume|enable/.test(a) ? 'ok' : 'muted') as 'bad' | 'ok' | 'muted';
  const cols: Col<L>[] = [
    { header: t('When', 'الوقت'), cell: (r) => <span className="whitespace-nowrap text-ink/70">{new Date(r.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span> },
    { header: t('Who', 'الشخص'), primary: true, cell: (r) => <span><b>{r.actor}</b> <span className="text-xs text-ink/50">{r.role}</span></span> },
    { header: t('Action', 'العملية'), cell: (r) => <Badge tone={tone(r.action)}>{r.action.replace(/^pass\./, 'coupon.').replace(/^(restaurant|merchant)\./, 'partner.')}</Badge> },
    { header: t('Item', 'العنصر'), cell: (r) => r.target ?? '—' },
    { header: t('Details', 'التفاصيل'), hideOnMobile: true, cell: (r) => <span className="break-words font-mono text-xs text-ink/60" dir="ltr">{r.details ? JSON.stringify(r.details) : ''}</span> }
  ];
  return (
    <>
      <PageHeader title={t('Audit log', 'سجل العمليات')} subtitle={t('Who did what, newest first. The log cannot be edited.', 'من فعل ماذا، الأحدث أولاً. لا يمكن تعديل السجل.')} />
      <DateRange from={range.from} to={range.to} onChange={(from, to) => { setRange({ from, to }); setPage(1); }} />
      <div className="relative max-w-md"><Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/40" /><input className="input !ps-9" placeholder={t('Search person, action or item (e.g. cancel, Ahmed)', 'ابحث بالشخص أو العملية أو العنصر')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      <div className="card !p-0">
        <DataTable rows={res?.rows ?? null} cols={cols} rowKey={(r) => r.id} empty={t('Nothing logged yet.', 'لا توجد عمليات مسجلة.')} />
        <div className="flex items-center justify-between border-t border-ink/10 p-3 text-sm">
          <span className="text-ink/60">{res ? `${res.count} ${t('records', 'سجل')}` : '…'}</span>
          <div className="flex items-center gap-2">
            <button className="btn-ghost btn-sm" disabled={!res || page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous"><ChevronLeft size={14} className="rtl:rotate-180" /></button>
            <span className="tabular-nums">{res ? `${res.page} / ${res.pages}` : '– / –'}</span>
            <button className="btn-ghost btn-sm" disabled={!res || page >= res.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next"><ChevronRight size={14} className="rtl:rotate-180" /></button>
          </div>
        </div>
      </div>
    </>
  );
}
