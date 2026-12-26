'use client';
import { useState } from 'react';
import { useLang, LangToggle } from '@/components/Lang';
import { QrCode, Wallet } from 'lucide-react';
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
      <section className="hidden grid-cols-2 grid-rows-[1.6fr_1fr] gap-3 p-3 lg:grid">
        <div className="col-span-2 flex flex-col justify-between rounded-[2rem] bg-brand p-10 text-white">
          <div className="grid h-14 w-14 place-items-center rounded-2xl rounded-br-md bg-accent text-2xl font-bold text-ink">K</div>
          <div><h1 className="whitespace-pre-line text-5xl font-bold leading-tight">{t('Credit, settled\nwithout paper.', 'رصيد يُسوّى\nبلا أوراق.')}</h1><p className="mt-4 max-w-md text-white/80">{t('Issue prepaid credit at the front desk, let guests spend it by QR at partner merchants, and settle every month from one ledger.', 'أصدر رصيداً مسبق الدفع من الاستقبال، ودع الضيوف ينفقونه بالرمز لدى التجار الشركاء، وسوِّ الحسابات شهرياً من سجل واحد.')}</p></div>
        </div>
        <div aria-hidden="true" className="grid place-items-center rounded-[2rem] rounded-tr-[7rem] bg-accent text-ink"><QrCode size={88} strokeWidth={1.4} /></div>
        <div aria-hidden="true" className="grid place-items-center rounded-[2rem] rounded-bl-[7rem] bg-ink text-white"><Wallet size={88} strokeWidth={1.4} /></div>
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
