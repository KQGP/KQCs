'use client';
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useMe } from '@/components/AppShell';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, BusyButton, Field, Modal, PageHeader, useUI } from '@/components/ui';
import { api, getCached, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type U = { id: string; username: string; name: string; role: 'ADMIN' | 'ACCOUNTANT' | 'STAFF'; active: boolean };

export default function Staff() {
  const { t } = useLang();
  const { confirm, prompt, toast } = useUI();
  const [us, setUs] = useState<U[] | null>(() => getCached<U[]>('/api/admin/staff'));
  const [form, setForm] = useState<{ id?: string; name: string; username: string; password: string; role: U['role'] } | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = !!useMe()?.owner;
  const load = useCallback(async () => { const r = await api('/api/admin/staff'); if (r.ok) setUs(r.data); }, []);
  useEffect(() => { load(); }, [load]);
  useRefetchOnFocus(load);
  useLive(load);
  const roleLabel = { ADMIN: t('Administrator', 'مدير'), ACCOUNTANT: t('Accountant', 'محاسب'), STAFF: t('Reception', 'استقبال') };

  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!form) return; setBusy(true);
    const r = form.id ? await api('/api/admin/staff', { method: 'PATCH', body: { id: form.id, name: form.name, role: form.role } }) : await api('/api/admin/staff', { body: form });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Saved', 'تم الحفظ')); setForm(null); load();
  }
  async function resetPw(u: U) {
    const password = await prompt({ title: t('Reset password', 'إعادة تعيين كلمة المرور'), label: `${u.name} · ${t('new password (8+ characters)', 'كلمة مرور جديدة (8 أحرف فأكثر)')}`, minLength: 8 });
    if (!password) return;
    const r = await api('/api/admin/staff', { method: 'PATCH', body: { id: u.id, password } });
    r.ok ? toast(t('Password changed', 'تم تغيير كلمة المرور')) : toast(r.data.error, 'bad');
  }
  async function remove(u: U) {
    if (!(await confirm({ title: t('Delete this account?', 'حذف هذا الحساب؟'), message: `${u.name} (${u.username}). ${t('Their past actions stay in the audit log. Consider disabling instead.', 'تبقى عملياتهم السابقة في سجل العمليات. فكّر في التعطيل بدلاً من الحذف.')}`, confirmText: t('Delete', 'حذف'), danger: true }))) return;
    const r = await api('/api/admin/staff', { method: 'DELETE', body: { id: u.id } });
    r.ok ? (toast(t('Deleted', 'تم الحذف')), load()) : toast(r.data.error, 'bad');
  }
  async function toggle(u: U) {
    if (u.active && !(await confirm({ title: t('Disable this account?', 'تعطيل هذا الحساب؟'), message: `${u.name} (${u.username})`, confirmText: t('Disable', 'تعطيل'), danger: true }))) return;
    const r = await api('/api/admin/staff', { method: 'PATCH', body: { id: u.id, active: !u.active } });
    r.ok ? load() : toast(r.data.error, 'bad');
  }

  const cols: Col<U>[] = [
    { header: t('Name', 'الاسم'), primary: true, cell: (u) => <span className="font-semibold">{u.name}</span> },
    { header: t('Username', 'اسم المستخدم'), cell: (u) => <span className="font-mono" dir="ltr">{u.username}</span> },
    { header: t('Role', 'الصلاحية'), cell: (u) => <Badge tone="brand">{roleLabel[u.role]}</Badge> },
    { header: t('Status', 'الحالة'), cell: (u) => <Badge tone={u.active ? 'ok' : 'bad'}>{u.active ? t('Active', 'نشط') : t('Disabled', 'معطل')}</Badge> },
    { header: '', actions: true, cell: (u) => (u.role === 'ADMIN' && !owner) ? <span className="text-xs text-ink/50">{t('Owner only', 'للمالك فقط')}</span> : (<>
      <button className="btn-ghost btn-sm" onClick={() => setForm({ id: u.id, name: u.name, username: u.username, password: '', role: u.role })}><Pencil size={13} />{t('Edit', 'تعديل')}</button>
      <button className="btn-ghost btn-sm" onClick={() => resetPw(u)}><KeyRound size={13} />{t('Password', 'كلمة المرور')}</button>
      <button className="btn-ghost btn-sm" onClick={() => toggle(u)}><Power size={13} />{u.active ? t('Disable', 'تعطيل') : t('Enable', 'تفعيل')}</button>
      {owner && <button className="btn-danger btn-sm" aria-label="Delete" onClick={() => remove(u)}><Trash2 size={13} /></button>}
    </>) }
  ];

  return (
    <>
      <PageHeader title={t('Staff accounts', 'حسابات الموظفين')} subtitle={t('Everyone signs in with their own account, and every action is logged under their name.', 'يدخل كل موظف بحسابه الخاص وتُسجل كل عملية باسمه.')} actions={<button className="btn" onClick={() => setForm({ name: '', username: '', password: '', role: 'STAFF' })}><Plus size={16} />{t('Add staff', 'إضافة موظف')}</button>} />
      <div className="grid gap-3 sm:grid-cols-3">
        {([['ADMIN', t('Everything: reception, accounting, partners, companies, staff and the audit log.', 'كل شيء: الاستقبال والمحاسبة والشركاء والشركات والموظفون وسجل العمليات.')], ['ACCOUNTANT', t('Accounting only: overview, ledger, statements, invoices and payouts.', 'المحاسبة فقط: النظرة العامة والدفتر والكشوف والفواتير والمدفوعات.')], ['STAFF', t('Reception only: issue coupons, top up, stop or cancel coupons, replace QR.', 'الاستقبال فقط: إصدار القسائم والشحن والإيقاف والإلغاء واستبدال الرمز.')]] as const).map(([r, d]) => (
          <div key={r} className="card !p-4"><Badge tone="brand">{roleLabel[r]}</Badge><p className="mt-2 text-sm text-ink/70">{d}</p></div>
        ))}
      </div>
      <div className="card !p-0"><DataTable rows={us} cols={cols} rowKey={(u) => u.id} rowClass={(u) => (u.active ? '' : 'opacity-60')} empty={t('No staff accounts yet. You are signed in as the built-in owner account.', 'لا توجد حسابات بعد. أنت مسجل بحساب المالك المدمج.')} /></div>
      {form && (
        <Modal title={form.id ? t('Edit staff', 'تعديل موظف') : t('Add staff', 'إضافة موظف')} onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('Full name', 'الاسم الكامل')}><input className="input" required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            {!form.id && <Field label={t('Username (letters, numbers, . _ -)', 'اسم المستخدم (حروف وأرقام . _ -)')}><input className="input" dir="ltr" required autoCapitalize="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>}
            {!form.id && <Field label={t('Password (8+ characters)', 'كلمة المرور (8 أحرف فأكثر)')}><input className="input" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>}
            <Field label={t('Role', 'الصلاحية')}><select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as U['role'] })}>{(['STAFF', 'ACCOUNTANT', 'ADMIN'] as const).filter((r) => owner || r !== 'ADMIN').map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</select></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setForm(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Save', 'حفظ')}</BusyButton></div>
          </form>
        </Modal>
      )}
    </>
  );
}
