'use client';
import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useArchive } from '@/components/useArchive';
import { useMe } from '@/components/AppShell';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, BusyButton, Field, Modal, PageHeader, useUI } from '@/components/ui';
import { api, getCached, money, noLeadingZero, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type C = { id: string; name: string; contactEmail: string; creditLimit: string; outstanding: string; active: boolean; passes: number; liveCards: number; stoppedByCompany: number; hasInvoices: boolean; archived: boolean };

export default function Companies() {
  const { t } = useLang();
  const { confirm, toast } = useUI();
  const [cs, setCs] = useState<C[] | null>(() => getCached<C[]>('/api/companies'));
  const [form, setForm] = useState<{ id?: string; name: string; contactEmail: string; creditLimit: string } | null>(null);
  const [choice, setChoice] = useState<{ c: C; stop: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = !!useMe()?.owner;
  const [showArchived, setShowArchived] = useState(false);
  const load = useCallback(async () => { const r = await api('/api/companies'); if (r.ok) setCs(r.data); }, []);
  const arch = useArchive('company', load);
  useEffect(() => { load(); }, [load]);
  useRefetchOnFocus(load);
  useLive(load);

  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!form) return; setBusy(true);
    const body = { name: form.name, contactEmail: form.contactEmail, creditLimit: form.creditLimit || '0' };
    const r = form.id ? await api('/api/companies', { method: 'PATCH', body: { id: form.id, ...body } }) : await api('/api/companies', { body });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Saved', 'تم الحفظ')); setForm(null); load();
  }
  async function applyToggle() {
    if (!choice) return; setBusy(true);
    const { c, stop } = choice;
    const r = await api('/api/companies', { method: 'PATCH', body: c.active ? { id: c.id, active: false, stopCards: stop } : { id: c.id, active: true, resumeCards: stop } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(c.active ? (stop ? t(`Disabled. ${r.data.cards} cards stopped.`, `تم التعطيل وإيقاف ${r.data.cards} بطاقة.`) : t('Disabled. Existing coupons keep working.', 'تم التعطيل. القسائم الحالية تعمل.')) : (stop ? t(`Enabled. ${r.data.cards} cards resumed.`, `تم التفعيل واستئناف ${r.data.cards} بطاقة.`) : t('Enabled.', 'تم التفعيل.')));
    setChoice(null); load();
  }
  async function remove(c: C) {
    if (!(await confirm({ title: t('Delete company?', 'حذف الشركة؟'), message: c.name, confirmText: t('Delete', 'حذف'), danger: true }))) return;
    const r = await api('/api/companies', { method: 'DELETE', body: { id: c.id } });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Deleted', 'تم الحذف')); load();
  }

  const cols: Col<C>[] = [
    { header: t('Company', 'الشركة'), primary: true, cell: (c) => <span className="font-semibold">{c.name}</span> },
    { header: t('Email', 'البريد'), hideOnMobile: true, cell: (c) => <span className="text-ink/70">{c.contactEmail || '—'}</span> },
    { header: t('Credit limit', 'حد الائتمان'), cell: (c) => <span className="tabular-nums">{Number(c.creditLimit) > 0 ? money(c.creditLimit) : t('No limit', 'بدون حد')}</span> },
    { header: t('Unspent credit', 'رصيد غير مستخدم'), cell: (c) => <b className="tabular-nums">{money(c.outstanding)}</b> },
    { header: t('Live coupons', 'قسائم فعالة'), cell: (c) => <span className="tabular-nums">{c.liveCards}{c.stoppedByCompany > 0 && <span className="ms-1 text-xs text-warn">(+{c.stoppedByCompany} {t('stopped', 'موقوفة')})</span>}</span> },
    { header: t('Status', 'الحالة'), cell: (c) => <Badge tone={c.archived ? 'muted' : c.active ? 'ok' : 'bad'}>{c.archived ? t('Archived', 'مؤرشفة') : c.active ? t('Active', 'نشطة') : t('Disabled', 'معطلة')}</Badge> },
    { header: '', actions: true, cell: (c) => c.archived ? (owner ? <button className="btn-ghost btn-sm" onClick={() => arch.restore(c)}><ArchiveRestore size={13} />{t('Restore', 'استعادة')}</button> : null) : (<>
      <button className="btn-ghost btn-sm" onClick={() => setForm({ id: c.id, name: c.name, contactEmail: c.contactEmail, creditLimit: Number(c.creditLimit) > 0 ? c.creditLimit : '' })}><Pencil size={13} />{t('Edit', 'تعديل')}</button>
      <button className="btn-ghost btn-sm" onClick={() => setChoice({ c, stop: c.active ? false : c.stoppedByCompany > 0 })}><Power size={13} />{c.active ? t('Disable', 'تعطيل') : t('Enable', 'تفعيل')}</button>
      {owner && <button className="btn-ghost btn-sm" onClick={() => arch.archive(c)}><Archive size={13} />{t('Archive', 'أرشفة')}</button>}
      {c.passes === 0 && !c.hasInvoices && <button className="btn-danger btn-sm" aria-label="Delete" onClick={() => remove(c)}><Trash2 size={13} /></button>}
    </>) }
  ];

  return (
    <>
      <PageHeader title={t('Companies', 'الشركات')} subtitle={t('Client companies that guests are issued credit under. Reception picks from this list.', 'الشركات العميلة التي تُصدر القسائم باسمها. يختار الاستقبال من هذه القائمة.')} actions={<><button className="btn-ghost" onClick={() => setShowArchived((v) => !v)}>{showArchived ? t('Hide archived', 'إخفاء المؤرشف') : `${t('Show archived', 'عرض المؤرشف')}${cs ? ` (${cs.filter((x) => x.archived).length})` : ''}`}</button><button className="btn" onClick={() => setForm({ name: '', contactEmail: '', creditLimit: '' })}><Plus size={16} />{t('Add company', 'إضافة شركة')}</button></>} />
      <div className="card !p-0"><DataTable rows={cs ? cs.filter((c) => showArchived || !c.archived) : null} cols={cols} rowKey={(c) => c.id} rowClass={(c) => (c.active && !c.archived ? '' : 'opacity-60')} empty={t('No companies yet. Add one so reception can issue coupons.', 'لا توجد شركات. أضف شركة ليتمكن الاستقبال من الإصدار.')} /></div>

      {form && (
        <Modal title={form.id ? t('Edit company', 'تعديل الشركة') : t('Add company', 'إضافة شركة')} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('Company name', 'اسم الشركة')}><input className="input" required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={t('Contact email', 'البريد الإلكتروني')}><input className="input" type="email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} /></Field>
            <Field label={t('Credit limit in SAR (empty = no limit)', 'حد الائتمان بالريال (فارغ = بدون حد)')}><input className="input" inputMode="decimal" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: noLeadingZero(e.target.value) })} /></Field>
            <p className="text-xs text-ink/50">{t('The limit caps the total unspent credit the company can hold at one time.', 'الحد يحدد إجمالي الرصيد غير المستخدم الذي يمكن أن تملكه الشركة في وقت واحد.')}</p>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setForm(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Save', 'حفظ')}</BusyButton></div>
          </form>
        </Modal>
      )}

      {choice && (
        <Modal title={choice.c.active ? t('Disable', 'تعطيل') + ' ' + choice.c.name : t('Enable', 'تفعيل') + ' ' + choice.c.name} onClose={() => setChoice(null)}>
          <div className="space-y-3">
            {choice.c.active ? (<>
              <p className="text-sm text-ink/70">{t('A disabled company cannot get new coupons. What should happen to its existing coupons?', 'لا يمكن إصدار قسائم جديدة لشركة معطلة. ماذا نفعل بقسائمها الحالية؟')}</p>
              {([[false, t('Keep existing coupons working', 'إبقاء القسائم الحالية تعمل'), t('Only block new coupons.', 'منع إصدار قسائم جديدة فقط.')], [true, t(`Stop all ${choice.c.liveCards} live cards`, `إيقاف كل القسائم الفعالة (${choice.c.liveCards})`), t('Payments are declined at once. Balances are kept and you can resume them later.', 'يُرفض الدفع فوراً. تبقى الأرصدة ويمكنك استئنافها لاحقاً.')]] as [boolean, string, string][]).map(([v, title, hint]) => (
                <label key={String(v)} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${choice.stop === v ? 'border-brand bg-brand/5' : 'border-ink/15'}`}>
                  <input type="radio" className="mt-1 accent-brand" checked={choice.stop === v} onChange={() => setChoice({ ...choice, stop: v })} /><span><span className="block font-semibold">{title}</span><span className="text-xs text-ink/60">{hint}</span></span>
                </label>
              ))}
            </>) : (<>
              <p className="text-sm text-ink/70">{t('The company can get new coupons again.', 'ستتمكن الشركة من الحصول على قسائم جديدة.')}</p>
              {choice.c.stoppedByCompany > 0 && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink/15 p-3"><input type="checkbox" className="mt-1 accent-brand" checked={choice.stop} onChange={(e) => setChoice({ ...choice, stop: e.target.checked })} /><span className="font-semibold">{t(`Also resume the ${choice.c.stoppedByCompany} cards stopped when it was disabled`, `استئناف ${choice.c.stoppedByCompany} بطاقة أُوقفت عند التعطيل`)}</span></label>}
            </>)}
            <div className="flex justify-end gap-2 pt-1"><button className="btn-ghost" onClick={() => setChoice(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy} className={choice.c.active ? 'btn !bg-bad hover:!bg-bad/90' : 'btn'} onClick={applyToggle}>{choice.c.active ? t('Disable company', 'تعطيل الشركة') : t('Enable company', 'تفعيل الشركة')}</BusyButton></div>
          </div>
        </Modal>
      )}
      {arch.dialog}
    </>
  );
}
