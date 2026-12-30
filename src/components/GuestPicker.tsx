'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { useLang } from './Lang';

export type Guest = { idNo: string; name: string; phone: string | null; email: string | null; note: string | null; cards: number; lastAt: string | null; company?: string | null; companyId?: string | null };

function useGuests(q: string, on: boolean) {
  const [rows, setRows] = useState<Guest[]>([]);
  useEffect(() => {
    if (!on) return setRows([]);
    let live = true;
    const h = setTimeout(() => api<Guest[]>(`/api/guests?q=${encodeURIComponent(q)}`, { noCache: true }).then((r) => { if (live && r.ok) setRows(r.data); }), 200);
    return () => { live = false; clearTimeout(h); };
  }, [q, on]);
  return rows;
}

/** Suggestions while typing, the "cards already issued" notice, and a side list with search. */
export default function GuestPicker({ name, idNo, onPick }: { name: string; idNo: string; onPick: (g: Guest) => void }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const typed = idNo.trim() || name.trim();
  const found = useGuests(typed, typed.length >= 2);
  const list = useGuests(q, open);
  const match = found.find((g) => (idNo.trim() ? g.idNo === idNo.trim() : g.name === name.trim()));
  const row = (g: Guest) => (
    <button type="button" key={g.idNo} onClick={() => { onPick(g); setOpen(false); }} className="flex w-full justify-between gap-3 p-2.5 text-start text-sm hover:bg-ink/5">
      <span><b>{g.name}</b> <span className="text-ink/50">· {g.idNo}{g.company ? ` · ${g.company}` : ''}</span></span><span className="text-ink/50">{g.cards} {t('cards', 'كوبون')}</span>
    </button>);
  return (
    <div className="space-y-2">
      <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(true)}>{t('Choose from guest list', 'اختيار من قائمة الضيوف')}</button>
      {match ? <p role="status" className="rounded-lg bg-warn/10 px-3 py-2 text-sm font-semibold text-warn">
          {match.name} ({match.idNo}): {t('cards already issued', 'عدد الكروت الصادرة سابقاً')}: {match.cards}
          {match.lastAt && ` · ${t('last', 'آخرها')} ${new Date(match.lastAt).toLocaleDateString('en-GB')}`}
        </p>
        : found.length > 0 && <div className="max-h-44 divide-y divide-ink/10 overflow-y-auto rounded-xl border border-ink/10">{found.slice(0, 6).map(row)}</div>}
      {open && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-ink/50 [animation:fade_.3s_ease_backwards]" onClick={() => setOpen(false)} />
          <aside className="drawer absolute inset-y-0 end-0 flex w-80 max-w-[90%] flex-col gap-2 bg-white p-3 shadow-xl">
            <input autoFocus className="input" placeholder={t('Search name, ID or phone', 'ابحث بالاسم أو الهوية أو الجوال')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
            <div className="min-h-0 flex-1 divide-y divide-ink/10 overflow-y-auto">{list.map(row)}</div>
          </aside>
        </div>)}
    </div>
  );
}
