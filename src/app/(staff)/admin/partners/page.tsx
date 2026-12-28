'use client';
import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Copy, KeyRound, Pencil, Plus, Power, Trash2, Users } from 'lucide-react';
import { PartnerUsers } from '@/components/PartnerUsers';
import { useArchive } from '@/components/useArchive';
import { useMe } from '@/components/AppShell';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, BusyButton, Field, Modal, PageHeader, useUI } from '@/components/ui';
import { api, getCached, money, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type R = { id: string; code: string | null; name: string; kind: Kind; archived: boolean; active: boolean; payable: string; used: boolean; users: number };
const KINDS = ['RESTAURANT', 'GROCERY', 'FUEL', 'OTHER'] as const;
type Kind = (typeof KINDS)[number];
const kindLabel = (k: Kind, t: (a: string, b: string) => string) => ({ RESTAURANT: t('Restaurant', 'مطعم'), GROCERY: t('Grocery store', 'بقالة'), FUEL: t('Fuel station', 'محطة وقود'), OTHER: t('Other', 'أخرى') })[k];


export default function Restaurants() {
  const { t } = useLang();
  const { confirm, prompt, toast } = useUI();
  const [rs, setRs] = useState<R[] | null>(() => getCached<R[]>('/api/admin/restaurants'));
  const [form, setForm] = useState<{ id?: string; name: string; code: string; pin: string; kind: Kind } | null>(null);
  const owner = !!useMe()?.owner;
  const [usersOf, setUsersOf] = useState<R | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [created, setCreated] = useState<{ name: string; code: string; pin: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await api('/api/admin/restaurants'); if (r.ok) setRs(r.data); }, []);
  const arch = useArchive('merchant', load);
  useEffect(() => { load(); }, [load]);
  useRefetchOnFocus(load);
  useLive(load);

  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!form) return; setBusy(true);
    const r = form.id ? await api('/api/admin/restaurants', { method: 'PATCH', body: { id: form.id, name: form.name, code: form.code, kind: form.kind } }) : await api('/api/admin/restaurants', { body: { name: form.name, code: form.code, pin: form.pin, kind: form.kind } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    if (!form.id) setCreated({ name: r.data.name, code: r.data.code, pin: form.pin });
    toast(t('Saved', 'تم الحفظ')); setForm(null); load();
  }
  async function resetPin(r: R) {
    const pin = await prompt({ title: t('Reset password', 'إعادة تعيين كلمة المرور'), label: `${r.name} · ${t('new password (6-20 characters)', 'كلمة مرور جديدة (6-20 حرفاً)')}`, minLength: 4, note: t('Every device signed in to this partner is signed out.', 'سيتم تسجيل خروج كل الأجهزة المسجلة لهذا الشريك.') });
    if (!pin) return;
    const res = await api('/api/admin/restaurants', { method: 'PATCH', body: { id: r.id, pin } });
    if (!res.ok) return toast(res.data.error, 'bad');
    setCreated({ name: r.name, code: r.code ?? r.id, pin }); load();
  }
  async function toggle(r: R) {
    if (r.active && !(await confirm({ title: t('Disable this partner?', 'تعطيل هذا الشريك؟'), message: t(`${r.name} is signed out on every device and cannot take payments until you enable it again.`, `سيتم تسجيل خروج ${r.name} من كل الأجهزة ولن يستطيع استقبال المدفوعات حتى تعيد تفعيله.`), confirmText: t('Disable', 'تعطيل'), danger: true }))) return;
    const res = await api('/api/admin/restaurants', { method: 'PATCH', body: { id: r.id, active: !r.active } });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast(r.active ? t('Disabled', 'تم التعطيل') : t('Enabled', 'تم التفعيل')); load();
  }
  async function remove(r: R) {
    if (!(await confirm({ title: t('Delete partner?', 'حذف الشريك؟'), message: r.name, confirmText: t('Delete', 'حذف'), danger: true }))) return;
    const res = await api('/api/admin/restaurants', { method: 'DELETE', body: { id: r.id } });
    if (!res.ok) return toast(res.data.error, 'bad');
    toast(t('Deleted', 'تم الحذف')); load();
  }

  const cols: Col<R>[] = [
    { header: t('Partner', 'الشريك'), primary: true, cell: (r) => <span className="font-semibold">{r.name}</span> },
    { header: t('Type', 'النوع'), cell: (r) => <Badge tone="brand">{kindLabel(r.kind, t)}</Badge> },
    { header: t('Sign-in ID', 'رقم الدخول'), cell: (r) => <span className="font-mono" dir="ltr">{r.code ?? '—'}</span> },
    { header: t('Status', 'الحالة'), cell: (r) => <Badge tone={r.archived ? 'muted' : r.active ? 'ok' : 'bad'}>{r.archived ? t('Archived', 'مؤرشف') : r.active ? t('Active', 'نشط') : t('Disabled', 'معطل')}</Badge> },
    { header: t('Amount owed', 'المبلغ المستحق'), cell: (r) => <b className="tabular-nums">{money(r.payable)} SAR</b> },
    { header: '', actions: true, cell: (r) => (<>
      {r.archived ? (owner && <button className="btn-ghost btn-sm" onClick={() => arch.restore(r)}><ArchiveRestore size={13} />{t('Restore', 'استعادة')}</button>) : (<>
      <button className="btn-ghost btn-sm" onClick={() => setForm({ id: r.id, name: r.name, code: r.code ?? '', pin: '', kind: r.kind })}><Pencil size={13} />{t('Edit', 'تعديل')}</button>
      <button className="btn-ghost btn-sm" onClick={() => setUsersOf(r)}><Users size={13} />{t('Users', 'المستخدمون')}{r.users > 0 && ` (${r.users})`}</button>
      <button className="btn-ghost btn-sm" onClick={() => resetPin(r)}><KeyRound size={13} />{t('Password', 'كلمة المرور')}</button>
      <button className="btn-ghost btn-sm" onClick={() => toggle(r)}><Power size={13} />{r.active ? t('Disable', 'تعطيل') : t('Enable', 'تفعيل')}</button>
      {owner && <button className="btn-ghost btn-sm" onClick={() => arch.archive(r)}><Archive size={13} />{t('Archive', 'أرشفة')}</button>}</>)}
      {!r.used && !r.archived && <button className="btn-danger btn-sm" aria-label="Delete" onClick={() => remove(r)}><Trash2 size={13} /></button>}
    </>) }
  ];

  return (
    <>
      <PageHeader title={t('Partners', 'الشركاء')} subtitle={t('Partners (restaurants, grocery stores, fuel stations…) and their cashier sign-ins.', 'الشركاء (مطاعم، بقالات، محطات وقود…) وحسابات الكاشير.')} actions={<><button className="btn-ghost" onClick={() => setShowArchived((v) => !v)}>{showArchived ? t('Hide archived', 'إخفاء المؤرشف') : `${t('Show archived', 'عرض المؤرشف')}${rs ? ` (${rs.filter((x) => x.archived).length})` : ''}`}</button><button className="btn" onClick={() => setForm({ name: '', code: '', pin: '', kind: 'RESTAURANT' })}><Plus size={16} />{t('Add partner', 'إضافة شريك')}</button></>} />
      <div className="card !p-0"><DataTable rows={rs ? rs.filter((r) => showArchived || !r.archived) : null} cols={cols} rowKey={(r) => r.id} rowClass={(r) => (r.active && !r.archived ? '' : 'opacity-60')} empty={t('No partners yet.', 'لا يوجد شركاء بعد.')} /></div>

      {form && (
        <Modal title={form.id ? t('Edit partner', 'تعديل الشريك') : t('Add partner', 'إضافة شريك')} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('Partner name', 'اسم الشريك')}><input className="input" required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={t('Type', 'النوع')}><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })}>{KINDS.map((k) => <option key={k} value={k}>{kindLabel(k, t)}</option>)}</select></Field>
            <Field label={t('Sign-in ID', 'رقم الدخول')}><input className="input" dir="ltr" placeholder={form.id ? '' : t('leave empty for the next number (1, 2, 3…)', 'اتركه فارغاً للرقم التالي (1، 2، 3…)')} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
            {!form.id && <Field label={t('Password (6-20 characters)', 'كلمة المرور (6-20 حرفاً)')}><input className="input" required minLength={6} maxLength={20} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value })} /></Field>}
            <div className="flex justify-end gap-2 pt-1"><button type="button" className="btn-ghost" onClick={() => setForm(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Save', 'حفظ')}</BusyButton></div>
          </form>
        </Modal>
      )}
      {created && (
        <Modal title={t('Cashier sign-in details', 'بيانات دخول الكاشير')} onClose={() => setCreated(null)}>
          <div className="space-y-3">
            <p className="text-sm text-ink/70">{t('Give this to the cashier at', 'أعطِ هذا للكاشير في')} <b>{created.name}</b>. {t('The password is not shown again.', 'لن تظهر كلمة المرور مرة أخرى.')}</p>
            <dl className="space-y-1 rounded-xl bg-ink/5 p-4 text-sm" dir="ltr">
              <div><dt className="inline text-ink/60">Page: </dt><dd className="inline font-semibold">{typeof window !== 'undefined' ? window.location.origin : ''}/cashier</dd></div>
              <div><dt className="inline text-ink/60">ID: </dt><dd className="inline font-mono font-semibold">{created.code}</dd></div>
              <div><dt className="inline text-ink/60">Password: </dt><dd className="inline font-mono font-semibold">{created.pin}</dd></div>
            </dl>
            <button className="btn w-full" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/cashier\nID: ${created.code}\nPassword: ${created.pin}`); toast(t('Copied', 'تم النسخ')); }}><Copy size={16} />{t('Copy details', 'نسخ البيانات')}</button>
          </div>
        </Modal>
      )}
      {usersOf && <PartnerUsers partner={usersOf} onClose={() => { setUsersOf(null); load(); }} />}
      {arch.dialog}
    </>
  );
}
