'use client';
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Power, Trash2 } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { Badge, BusyButton, Field, Modal, Skeleton, useUI } from '@/components/ui';
import { api } from '@/lib/client';

type U = { id: string; username: string; name: string; active: boolean };
const URL_ = '/api/admin/restaurants/users';
const EMPTY = { name: '', username: '', password: '' };

export function PartnerUsers({ partner, onClose }: { partner: { id: string; name: string; code: string | null }; onClose: () => void }) {
  const { t } = useLang();
  const { confirm, prompt, toast } = useUI();
  const [users, setUsers] = useState<U[] | null>(null);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await api<U[]>(`${URL_}?partnerId=${partner.id}`, { noCache: true }); if (r.ok) setUsers(r.data); }, [partner.id]);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await api(URL_, { body: { partnerId: partner.id, ...f } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('User added', 'تمت إضافة المستخدم')); setF(EMPTY); load();
  }
  async function change(method: 'PATCH' | 'DELETE', body: Record<string, unknown>, done: string) {
    const r = await api(URL_, { method, body });
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(done); load();
  }
  async function reset(u: U) {
    const password = await prompt({ title: t('Reset password', 'إعادة تعيين كلمة المرور'), label: `${u.name} · ${t('new password (6-20 characters)', 'كلمة مرور جديدة (6-20 حرفاً)')}`, minLength: 4, note: t('This user is signed out everywhere.', 'سيتم تسجيل خروج هذا المستخدم من كل الأجهزة.') });
    if (password) await change('PATCH', { id: u.id, password }, t('Saved', 'تم الحفظ'));
  }
  async function remove(u: U) {
    if (await confirm({ title: t('Delete user?', 'حذف المستخدم؟'), message: u.name, confirmText: t('Delete', 'حذف'), danger: true })) await change('DELETE', { id: u.id }, t('Deleted', 'تم الحذف'));
  }

  return (
    <Modal title={`${t('Users', 'المستخدمون')} · ${partner.name}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-ink/60">{t('Each user signs in with the partner ID, their username and their own password.', 'يسجل كل مستخدم الدخول برقم الشريك واسم المستخدم وكلمة المرور الخاصة به.')} <b dir="ltr">ID: {partner.code ?? partner.id}</b></p>
        <ul className="divide-y divide-ink/10 rounded-xl border border-ink/10">
          {users === null ? <li className="p-3"><Skeleton className="h-5 w-40" /></li>
            : users.length === 0 ? <li className="p-4 text-center text-sm text-ink/50">{t('No extra users yet. The main password still works.', 'لا يوجد مستخدمون إضافيون. كلمة المرور الرئيسية ما زالت تعمل.')}</li>
            : users.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0"><div className="truncate font-semibold">{u.name} {!u.active && <Badge tone="bad">{t('Disabled', 'معطل')}</Badge>}</div><div className="font-mono text-xs text-ink/50" dir="ltr">{u.username}</div></div>
                <div className="flex gap-1">
                  <button className="btn-ghost btn-sm" onClick={() => reset(u)} title={t('Password', 'كلمة المرور')} aria-label={t('Password', 'كلمة المرور')}><KeyRound size={13} /></button>
                  <button className="btn-ghost btn-sm" onClick={() => change('PATCH', { id: u.id, active: !u.active }, u.active ? t('Disabled', 'تم التعطيل') : t('Enabled', 'تم التفعيل'))}><Power size={13} />{u.active ? t('Disable', 'تعطيل') : t('Enable', 'تفعيل')}</button>
                  <button className="btn-danger btn-sm" onClick={() => remove(u)} aria-label={t('Delete', 'حذف')}><Trash2 size={13} /></button>
                </div>
              </li>))}
        </ul>
        <form onSubmit={add} className="space-y-3 border-t border-ink/10 pt-3">
          <h3 className="font-bold">{t('Add user', 'إضافة مستخدم')}</h3>
          <Field label={t('Full name', 'الاسم الكامل')}><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t('Username', 'اسم المستخدم')}><input className="input" dir="ltr" required autoCapitalize="off" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
          <Field label={t('Password (6-20 characters)', 'كلمة المرور (6-20 حرفاً)')}><input className="input" required minLength={6} maxLength={20} autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          <div className="flex justify-end"><BusyButton busy={busy}>{t('Add user', 'إضافة مستخدم')}</BusyButton></div>
        </form>
      </div>
    </Modal>
  );
}
