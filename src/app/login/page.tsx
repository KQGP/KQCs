'use client';
import { useState } from 'react';
import { useLang, LangToggle } from '@/components/Lang';
import { Field } from '@/components/ui';

export default function Login() {
  const { t } = useLang();
  const [f, setF] = useState({ username: '', password: '', remember: true });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(j.error ?? 'Error'); setBusy(false); return; }
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : j.home;
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="grid h-12 w-12 place-items-center rounded-xl border border-accent/60 bg-brand text-2xl font-bold">K</div>
        <div><h1 className="text-4xl font-bold leading-tight tracking-tight">{t('Credit, settled\nwithout paper.', 'رصيد يُسوّى\nبلا أوراق.')}</h1><p className="mt-4 max-w-sm text-white/60">{t('Issue prepaid credit at the front desk, let guests spend it by QR at partner merchants, and settle every month from one ledger.', 'أصدر رصيداً مسبق الدفع من الاستقبال، ودع الضيوف ينفقونه بالرمز لدى التجار الشركاء، وسوِّ الحسابات شهرياً من سجل واحد.')}</p></div>
        <div className="h-1 w-16 rounded bg-accent" />
      </section>
      <section className="flex flex-col justify-center p-6 sm:p-12">
        <div className="mx-auto w-full max-w-sm space-y-5">
          <div className="flex items-center justify-between"><h2 className="text-2xl font-bold">{t('Staff sign in', 'دخول الموظفين')}</h2><LangToggle /></div>
          <form onSubmit={submit} className="space-y-4">
            <Field label={t('Username', 'اسم المستخدم')}><input className="input" required autoFocus autoComplete="username" autoCapitalize="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
            <Field label={t('Password', 'كلمة المرور')}><input className="input" type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand" checked={f.remember} onChange={(e) => setF({ ...f, remember: e.target.checked })} />{t('Keep me signed in for 30 days', 'ابقني مسجلاً لمدة 30 يوماً')}</label>
            {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{err}</p>}
            <button className="btn w-full !py-3" disabled={busy}>{busy ? '…' : t('Sign in', 'دخول')}</button>
          </form>
          <p className="text-center text-sm text-ink/60">{t('Merchant cashier?', 'كاشير تاجر؟')} <a className="font-semibold text-brand underline" href="/cashier">{t('Sign in here', 'سجّل الدخول هنا')}</a></p>
        </div>
      </section>
    </main>
  );
}
