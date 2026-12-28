'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLang } from '@/components/Lang';
import { useMe } from '@/components/AppShell';
import { DateRange } from '@/components/DateRange';
import { Field, Modal, PageHeader, Stat, useUI } from '@/components/ui';
import { api, money, riyadhToday } from '@/lib/client';
import { useLive } from '@/lib/live';
import type { Guest } from '@/components/GuestPicker';

type Report = { totals: Record<'cards' | 'issued' | 'topups' | 'spent' | 'voided' | 'balance', number>; cards: { id: string; at: string; company: string; initial: string; balance: string; status: string; note: string | null }[] };
const EMPTY = { oldId: '', idNo: '', name: '', phone: '', email: '', note: '' };

export default function Guests() {
  const { t } = useLang();
  const { toast } = useUI();
  const canEdit = useMe()?.role !== 'ACCOUNTANT';
  const today = riyadhToday();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Guest[]>([]);
  const [sel, setSel] = useState<Guest | null>(null);
  const [range, setRange] = useState({ from: `${today.slice(0, 4)}-01-01`, to: today });
  const [rep, setRep] = useState<Report | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);

  const load = useCallback(async () => { const r = await api(`/api/guests?q=${encodeURIComponent(q)}`, { noCache: true }); if (r.ok) setRows(r.data); }, [q]);
  const loadRep = useCallback(async () => {
    if (!sel) return;
    const r = await api<Report>(`/api/guests?id=${encodeURIComponent(sel.idNo)}&from=${range.from}&to=${range.to}`, { noCache: true });
    if (r.ok) setRep(r.data);
  }, [sel, range]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setRep(null); void loadRep(); }, [loadRep]);
  useLive(() => { void load(); void loadRep(); });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await api('/api/guests', { body: form });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Saved', 'تم الحفظ')); setForm(null); setSel(null); void load();
  }
  const labels = { cards: t('Cards', 'عدد الكوبونات'), issued: t('Card credit', 'رصيد الإصدار'), topups: t('Added credit', 'رصيد مضاف'), spent: t('Spent', 'المصروف'), voided: t('Voided', 'الملغى/المنتهي'), balance: t('Balance now', 'الرصيد الحالي') };
  const fields = [['name', t('Name', 'الاسم')], ['idNo', t('ID', 'الهوية')], ['phone', t('Phone', 'الجوال')], ['email', t('Email', 'البريد')], ['note', t('Note', 'ملاحظة')]] as const;

  return (
    <>
      <PageHeader title={t('Guests', 'سجل الضيوف')} subtitle={t('Guest details and what each one received.', 'بيانات الضيوف وما استلمه كل ضيف.')} />
      <div className="flex flex-wrap gap-2">
        <input className="input !w-72" placeholder={t('Search name, ID or phone', 'ابحث بالاسم أو الهوية أو الجوال')} value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit && <button className="btn" onClick={() => setForm(EMPTY)}>{t('Add guest', 'إضافة ضيف')}</button>}
      </div>
      <ul className="card max-h-80 divide-y divide-ink/10 overflow-y-auto !p-0">
        {rows.map((g) => (
          <li key={g.idNo} className={`flex items-center justify-between gap-2 p-3 ${sel?.idNo === g.idNo ? 'bg-ink/5' : ''}`}>
            <button className="flex-1 text-start" onClick={() => setSel(g)}><b>{g.name}</b> <span className="text-ink/50">· {g.idNo} · {g.cards} {t('cards', 'كوبون')}</span></button>
            {canEdit && <button className="btn-ghost btn-sm" onClick={() => setForm({ oldId: g.idNo, idNo: g.idNo, name: g.name, phone: g.phone ?? '', email: g.email ?? '', note: g.note ?? '' })}>{t('Edit', 'تعديل')}</button>}
          </li>))}
        {!rows.length && <li className="p-6 text-center text-sm text-ink/50">{t('No guests found.', 'لا يوجد ضيوف.')}</li>}
      </ul>
      {sel && (<section className="space-y-3">
        <h2 className="text-lg font-bold">{sel.name} · {sel.idNo}</h2>
        <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <div className="grid gap-3 sm:grid-cols-3">{(Object.keys(labels) as (keyof typeof labels)[]).map((k) => <Stat key={k} label={labels[k]} value={rep ? (k === 'cards' ? rep.totals.cards : money(rep.totals[k])) : null} />)}</div>
        <ul className="card divide-y divide-ink/10 !p-0 text-sm">
          {rep?.cards.map((c) => <li key={c.id} className="flex justify-between gap-3 p-3"><span>{new Date(c.at).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh' })} · {c.company} · {c.status}{c.note && <span className="block text-ink/60">{c.note}</span>}</span><b className="tabular-nums">{c.balance} / {c.initial}</b></li>)}
        </ul>
        <button className="btn-ghost no-print" onClick={() => window.print()}>{t('Print', 'طباعة')}</button>
      </section>)}
      {form && (
        <Modal title={form.oldId ? t('Edit guest', 'تعديل ضيف') : t('Add guest', 'إضافة ضيف')} onClose={() => setForm(null)}>
          <form className="space-y-3" onSubmit={save}>
            {fields.map(([k, label]) => <Field key={k} label={label}><input className="input" required={k === 'name' || k === 'idNo'} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
            <div className="flex justify-end"><button className="btn">{t('Save', 'حفظ')}</button></div>
          </form>
        </Modal>)}
    </>
  );
}
