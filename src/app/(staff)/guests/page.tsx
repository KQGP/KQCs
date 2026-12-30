'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLang } from '@/components/Lang';
import { useMe } from '@/components/AppShell';
import { DateRange } from '@/components/DateRange';
import { Field, Modal, PageHeader, Stat, useUI } from '@/components/ui';
import { api, money, riyadhToday } from '@/lib/client';
import { normalizePhone } from '@/lib/contact';
import { useLive } from '@/lib/live';
import type { Guest } from '@/components/GuestPicker';

type Report = { totals: Record<'cards' | 'issued' | 'topups' | 'spent' | 'voided' | 'balance', number>; ops: { at: string; source: 'ours' | 'partners'; action: string; card: string; amount: string | null; by: string; note: string }[] };
const EMPTY = { oldId: '', idNo: '', name: '', phone: '', email: '', note: '', companyId: '' };

export default function Guests() {
  const { t } = useLang();
  const { toast, confirm } = useUI();
  const isAdmin = useMe()?.role === 'ADMIN';
  const me = useMe();
  const org = me?.org ?? '';
  const [scope, setScope] = useState<'all' | 'ours' | 'partners'>('all');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const today = riyadhToday();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Guest[]>([]);
  const [sel, setSel] = useState<Guest | null>(null);
  const [range, setRange] = useState({ from: `${today.slice(0, 4)}-01-01`, to: today });
  const [rep, setRep] = useState<Report | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { void api('/api/companies?active=1&lite=1').then((r) => { if (r.ok) setCompanies(r.data); }); }, []);

  const load = useCallback(async () => { const r = await api(`/api/guests?q=${encodeURIComponent(q)}`, { noCache: true }); if (r.ok) setRows(r.data); }, [q]);
  const loadRep = useCallback(async () => {
    if (!sel) return;
    const r = await api<Report>(`/api/guests?id=${encodeURIComponent(sel.idNo)}&from=${range.from}&to=${range.to}`, { noCache: true });
    if (r.ok) setRep(r.data);
  }, [sel, range]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setRep(null); void loadRep(); }, [loadRep]);
  useLive(() => { void load(); void loadRep(); });

  const pick = (g: Guest) => { setSel(g); setPhone(g.phone ?? ''); setEmail(g.email ?? ''); };
  const ops = rep?.ops.filter((o) => scope === 'all' || o.source === scope) ?? [];
  const when = (d: string) => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });

  function whatsapp() {
    if (!sel || !rep) return;
    const p = normalizePhone(phone);
    if (!p) return toast(t('Enter a valid phone number', 'أدخل رقم جوال صحيح'), 'bad');
    const lines = ops.slice(0, 20).map((o) => `${when(o.at)} | ${o.action}${o.amount ? ` | ${o.amount} SAR` : ''}`);
    if (ops.length > 20) lines.push(`… +${ops.length - 20}`);
    window.open(`https://wa.me/${p}?text=${encodeURIComponent([`${org} · ${sel.name}`, `${range.from} → ${range.to}`, ...lines].join('\n'))}`, '_blank', 'noopener');
  }
  async function sendEmail() {
    if (!me?.emailEnabled) {
      const body = [`${me?.org ?? ''} · ${sel!.name}`, `${range.from} → ${range.to}`, ...ops.slice(0, 20).map((o) => `${new Date(o.at).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh' })} | ${o.action}${o.amount ? ` | ${o.amount} SAR` : ''}`)];
      window.location.href = `mailto:${encodeURIComponent((sel!.email ?? '').trim()).replace('%40', '@')}?body=${encodeURIComponent(body.join('\n'))}`;
      return;
    }
    if (!sel) return;
    const r = await api('/api/guests/send', { body: { id: sel.idNo, from: range.from, to_date: range.to, scope, to: email } });
    toast(r.ok ? t('Sent', 'تم الإرسال') : r.data.error, r.ok ? undefined : 'bad');
  }

  async function remove(g: Guest) {
    if (!(await confirm({ title: t('Delete this guest?', 'حذف هذا الضيف؟'), message: g.name, confirmText: t('Delete', 'حذف'), danger: true }))) return;
    const r = await api(`/api/guests?id=${encodeURIComponent(g.idNo)}`, { method: 'DELETE' });
    if (!r.ok) return toast(r.data.error, 'bad');
    setSel(null); void load();
  }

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
      <div className="no-print space-y-4">
      <PageHeader title={t('Guests', 'سجل الضيوف')} subtitle={t('Guest details and full history.', 'بيانات الضيوف وسجلهم الكامل.')} />
      <div className="flex flex-wrap gap-2">
        <input className="input !w-72" placeholder={t('Search company, name, ID or phone', 'ابحث بالشركة أو الاسم أو الهوية أو الجوال')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={() => setForm(EMPTY)}>{t('Add guest', 'إضافة ضيف')}</button>
      </div>
      <div className="card max-h-80 overflow-auto !p-0">
        <table className="tbl">
          <thead><tr><th>{t('Company', 'الشركة')}</th><th>{t('Name', 'الاسم')}</th><th>{t('ID', 'الهوية')}</th><th>{t('Cards', 'الكوبونات')}</th><th /></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.idNo} tabIndex={0} onClick={() => pick(g)} onKeyDown={(e) => e.key === 'Enter' && pick(g)} className={`cursor-pointer hover:bg-ink/5 ${sel?.idNo === g.idNo ? 'bg-ink/10' : ''}`}>
                <td>{g.company ?? '—'}</td><td className="font-semibold">{g.name}</td><td>{g.idNo}</td><td>{g.cards}</td>
                <td className="text-end"><button className="btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); setForm({ oldId: g.idNo, idNo: g.idNo, name: g.name, phone: g.phone ?? '', email: g.email ?? '', note: g.note ?? '', companyId: g.companyId ?? '' }); }}>{t('Edit', 'تعديل')}</button>{isAdmin && g.cards === 0 && <button className="btn-danger btn-sm ms-1" onClick={(e) => { e.stopPropagation(); void remove(g); }}>{t('Delete', 'حذف')}</button>}</td>
              </tr>))}
            {!rows.length && <tr><td colSpan={5} className="text-center text-ink/50">{t('No guests found.', 'لا يوجد ضيوف.')}</td></tr>}
          </tbody>
        </table>
      </div>
      </div>
      {sel && (<section className="doc space-y-3">
        <div className="hidden border-b-2 border-ink pb-2 print:block"><div className="text-xl font-bold">{org}</div><div>{t('Guest statement', 'كشف حساب ضيف')} · {range.from} → {range.to}</div></div>
        <h2 className="text-lg font-bold">{sel.name} · {sel.idNo}{sel.company ? ` · ${sel.company}` : ''}</h2>
        <div className="no-print space-y-2">
          <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
          <div className="flex flex-wrap gap-1.5">{([['all', t('Both', 'الكل')], ['ours', t('Our operations', 'عملياتنا')], ['partners', t('Partner transactions', 'عمليات التجار')]] as const).map(([v, l]) => <button key={v} className={`btn-sm ${scope === v ? 'btn' : 'btn-ghost'}`} onClick={() => setScope(v)}>{l}</button>)}</div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3 print:grid-cols-3">{(Object.keys(labels) as (keyof typeof labels)[]).map((k) => <Stat key={k} label={labels[k]} value={rep ? (k === 'cards' ? rep.totals.cards : money(rep.totals[k])) : null} />)}</div>
        <div className="card overflow-x-auto !p-0 print:overflow-visible">
          <table className="tbl print:text-xs">
            <thead><tr><th>{t('Date', 'التاريخ')}</th><th>{t('Operation', 'العملية')}</th><th>{t('Company', 'الشركة')}</th><th>{t('Amount', 'المبلغ')}</th><th>{t('By', 'بواسطة')}</th><th>{t('Note', 'ملاحظة')}</th></tr></thead>
            <tbody>
              {ops.map((o, i) => <tr key={i} className="break-inside-avoid"><td>{when(o.at)}</td><td>{o.action}</td><td>{o.card}</td><td className="tabular-nums">{o.amount ?? ''}</td><td>{o.by}</td><td>{o.note}</td></tr>)}
              {rep && !ops.length && <tr><td colSpan={6} className="text-center text-ink/50">{t('No operations in this period.', 'لا توجد عمليات في هذه الفترة.')}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button className="btn" disabled={!rep} onClick={() => window.print()}>{t('Print / PDF', 'طباعة / PDF')}</button>
          <input className="input !w-44" dir="ltr" type="tel" placeholder="05xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button className="btn-ghost" disabled={!rep} onClick={whatsapp}>WhatsApp</button>
          <input className="input !w-56" dir="ltr" type="email" placeholder="email@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-ghost" disabled={!rep || !email} onClick={sendEmail}>{t('Send email', 'إرسال بالبريد')}</button>
        </div>
      </section>)}
      {form && (
        <Modal title={form.oldId ? t('Edit guest', 'تعديل ضيف') : t('Add guest', 'إضافة ضيف')} onClose={() => setForm(null)}>
          <form className="space-y-3" onSubmit={save}>
            {fields.map(([k, label]) => <Field key={k} label={label}><input className="input" required={k === 'name' || k === 'idNo'} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
            <Field label={t('Company', 'الشركة')}>
              <select className="input" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                <option value="">—</option>
                {/* A disabled company is not in the list; keep it selectable so saving does not drop it. */}
                {form.companyId && !companies.some((c) => c.id === form.companyId) && <option value={form.companyId}>{rows.find((g) => g.idNo === form.oldId)?.company}</option>}
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <div className="flex justify-end"><button className="btn">{t('Save', 'حفظ')}</button></div>
          </form>
        </Modal>)}
    </>
  );
}
