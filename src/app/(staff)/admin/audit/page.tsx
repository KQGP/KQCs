'use client';
import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, PageHeader } from '@/components/ui';
import { api, getCached } from '@/lib/client';

type L = { id: string; at: string; actor: string; role: string; action: string; target: string | null; details: Record<string, unknown> | null };

export default function Audit() {
  const { t, lang } = useLang();
  const [q, setQ] = useState('');
  const url = `/api/admin/audit?q=${encodeURIComponent(q)}`;
  const [rows, setRows] = useState<L[] | null>(() => getCached<L[]>(url));
  const firstRef = useRef(true);
  useEffect(() => {
    const cached = getCached<L[]>(url);
    if (cached) setRows(cached);
    const ac = new AbortController();
    const run = async () => {
      try {
        const r = await api<L[]>(url, { signal: ac.signal });
        if (!ac.signal.aborted && r.ok) setRows(r.data);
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
  }, [url, q]);
  const tone = (a: string) => (/cancel|stop|disable|delete|reverse|void/.test(a) ? 'bad' : /settlement|topup|issue|paid|resume|enable/.test(a) ? 'ok' : 'muted') as 'bad' | 'ok' | 'muted';
  const cols: Col<L>[] = [
    { header: t('When', 'الوقت'), cell: (r) => <span className="whitespace-nowrap text-ink/70">{new Date(r.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span> },
    { header: t('Who', 'الشخص'), primary: true, cell: (r) => <span><b>{r.actor}</b> <span className="text-xs text-ink/50">{r.role}</span></span> },
    { header: t('Action', 'العملية'), cell: (r) => <Badge tone={tone(r.action)}>{r.action}</Badge> },
    { header: t('Item', 'العنصر'), cell: (r) => r.target ?? '—' },
    { header: t('Details', 'التفاصيل'), hideOnMobile: true, cell: (r) => <span className="break-words font-mono text-xs text-ink/60" dir="ltr">{r.details ? JSON.stringify(r.details) : ''}</span> }
  ];
  return (
    <>
      <PageHeader title={t('Audit log', 'سجل العمليات')} subtitle={t('Who did what, newest first. The log cannot be edited.', 'من فعل ماذا، الأحدث أولاً. لا يمكن تعديل السجل.')} />
      <div className="relative max-w-md"><Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/40" /><input className="input !ps-9" placeholder={t('Search person, action or item (e.g. cancel, Ahmed)', 'ابحث بالشخص أو العملية أو العنصر')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="card !p-0"><DataTable rows={rows} cols={cols} rowKey={(r) => r.id} empty={t('Nothing logged yet.', 'لا توجد عمليات مسجلة.')} /></div>
    </>
  );
}
