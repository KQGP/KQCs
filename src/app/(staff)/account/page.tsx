'use client';
import { useEffect, useState } from 'react';
import { useLang } from '@/components/Lang';
import { Badge, BusyButton, Field, PageHeader, Skeleton, useUI } from '@/components/ui';
import { api } from '@/lib/client';

export default function Account() {
  const { t } = useLang();
  const { toast } = useUI();
  const [me, setMe] = useState<{ name: string; role: string; owner: boolean } | null>(null);
  const [f, setF] = useState({ current: '', next: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/auth/me').then((r) => r.ok && setMe(r.data)); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await api('/api/auth/password', { body: f }); setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(t('Password changed', 'تم تغيير كلمة المرور')); setF({ current: '', next: '' });
  }
  return (
    <>
      <PageHeader title={t('My account', 'حسابي')} />
      <div className="card max-w-md space-y-4">
        {!me ? <><Skeleton className="h-6 w-40" /><Skeleton className="h-10" /><Skeleton className="h-10" /></> : (<>
          <div className="flex items-center justify-between"><div className="text-lg font-bold">{me.name}</div><Badge tone="brand">{me.role}</Badge></div>
          {me.owner ? <p className="text-sm text-ink/70">{t('The owner password is set in Vercel (OWNER_PASSWORD). Create named accounts under Staff accounts.', 'كلمة مرور المالك تُضبط في Vercel (OWNER_PASSWORD). أنشئ حسابات بأسماء من صفحة حسابات الموظفين.')}</p> : (
            <form onSubmit={save} className="space-y-3">
              <Field label={t('Current password', 'كلمة المرور الحالية')}><input className="input" type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
              <Field label={t('New password (8+ characters)', 'كلمة مرور جديدة (8 أحرف فأكثر)')}><input className="input" type="password" required minLength={8} autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
              <BusyButton busy={busy}>{t('Change password', 'تغيير كلمة المرور')}</BusyButton>
            </form>
          )}
        </>)}
      </div>
    </>
  );
}
