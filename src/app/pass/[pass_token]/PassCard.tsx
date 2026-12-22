'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';
import { useLang, LangToggle } from '@/components/Lang';

type H = { id: string; at: string; amount: string; restaurant: string; cancelled: boolean };
type S = { balance: string; status: string; stopReason: string | null; expiresAt: string; history: H[] };

function countdown(to: string, t: (a: string, b: string) => string) {
  const ms = new Date(to).getTime() - Date.now();
  if (ms <= 0) return t('Expired', 'منتهية');
  const d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, m = Math.floor(ms / 60000) % 60;
  return `${d ? d + t('d ', 'ي ') : ''}${h}${t('h ', 'س ')}${m}${t('m', 'د')}`;
}

export default function PassCard({ token, qrValue, org, guest, company, room, walletEnabled, initial }: { token: string; qrValue: string; org: string; guest: string; company: string; room: string; walletEnabled: boolean; initial: S }) {
  const { t, lang } = useLang();
  const [s, setS] = useState<S>(initial);
  const [qr, setQr] = useState('');
  const [, tick] = useState(0);
  useEffect(() => { QRCode.toDataURL(qrValue, { width: 720, margin: 2, errorCorrectionLevel: 'M' }).then(setQr); }, [qrValue]);
  useEffect(() => {
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await fetch(`/api/passes/${token}/state`, { cache: 'no-store' });
      if (r.ok) setS(await r.json());
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    const a = setInterval(poll, 20000), b = setInterval(() => tick((n) => n + 1), 30000);
    return () => { document.removeEventListener('visibilitychange', onVisible); clearInterval(a); clearInterval(b); };
  }, [token]);
  const dead = s.status !== 'ACTIVE';

  return (
    <main className="min-h-screen bg-ink px-4 py-6">
      <div className="mx-auto max-w-sm space-y-4">
        <div className="flex items-center justify-between text-white">
          <span className="flex items-center gap-2 font-bold"><span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/60 bg-brand">{org.slice(0, 1)}</span>{org}</span>
          <LangToggle />
        </div>

        <section className="overflow-hidden rounded-3xl bg-white shadow-xl">
          <div className="bg-brand px-6 pb-5 pt-6 text-white">
            <div className="text-xs font-semibold uppercase tracking-widest text-white/70">{company}</div>
            <div className="mt-0.5 text-xl font-bold">{guest}</div>
            <div className="mt-5 text-xs font-semibold uppercase tracking-widest text-white/70">{t('Balance', 'الرصيد')}</div>
            <div className="text-5xl font-bold tabular-nums">{s.balance}<span className="ms-2 text-lg font-medium text-white/70">SAR</span></div>
            <div className="mt-2 text-sm text-white/80">{dead ? (s.status === 'SUSPENDED' ? (s.stopReason === 'CANCELLED' ? t('This pass was cancelled', 'تم إلغاء هذه البطاقة') : t('This pass is stopped for now. Please contact reception.', 'هذه البطاقة موقوفة حالياً. يرجى مراجعة الاستقبال.')) : t('This pass has expired', 'انتهت صلاحية هذه البطاقة')) : `${t('Expires in', 'تنتهي خلال')} ${countdown(s.expiresAt, t)}`}</div>
          </div>
          <div className="relative border-t-2 border-dashed border-ink/15 px-6 pb-6 pt-5 text-center">
            <div className="absolute -top-3 start-[-12px] h-6 w-6 rounded-full bg-ink" /><div className="absolute -top-3 end-[-12px] h-6 w-6 rounded-full bg-ink" />
            <div className={dead ? 'opacity-25' : ''}>{qr && /* eslint-disable-next-line @next/next/no-img-element */ <img src={qr} alt="QR code" className="mx-auto h-60 w-60" />}</div>
            <p className="mt-2 text-sm font-medium">{t('Show this code to the cashier', 'أظهر هذا الرمز للكاشير')}</p>
            <div className="mt-3 flex flex-col gap-2">
              {walletEnabled && !dead && <a href={`/api/passes/${token}/google`} className="btn w-full !bg-ink !py-3 !text-base">{t('Add to Google Wallet', 'أضف إلى Google Wallet')}</a>}
              {qr && <a href={qr} download="kqcs-card.png" className="btn-ghost w-full"><Download size={14} />{t('Save QR image', 'حفظ صورة الرمز')}</a>}
            </div>
          </div>
        </section>

        <section className="rounded-2xl bg-white/10 p-4 text-sm text-white">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-white/60">{t('Your card', 'بطاقتك')}</h2>
          <dl className="space-y-1.5">
            {([[t('Guest', 'الضيف'), guest], [t('Company', 'الشركة'), company], [t('Room / ID', 'الغرفة / الهوية'), room], [t('Valid until', 'صالحة حتى'), new Date(s.expiresAt).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' })]] as [string, string][]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-white/60">{k}</dt><dd className="text-end font-medium">{v}</dd></div>
            ))}
          </dl>
        </section>

        {s.history.length > 0 && (
          <section className="rounded-2xl bg-white/10 p-4 text-white">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-white/60">{t('Recent purchases', 'آخر المشتريات')}</h2>
            <ul className="divide-y divide-white/10 text-sm">
              {s.history.map((x) => (
                <li key={x.id} className="flex items-center justify-between py-2">
                  <div><div className="font-medium">{x.restaurant}{x.cancelled && <span className="ms-2 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase">{t('Cancelled', 'ملغاة')}</span>}</div><div className="text-xs text-white/50">{new Date(x.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</div></div>
                  <div className={`font-bold tabular-nums ${x.cancelled ? 'text-white/40 line-through' : ''}`}>−{x.amount}</div>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-center text-xs text-white/40">{t('Tip: save the QR image so it opens even without internet.', 'نصيحة: احفظ صورة الرمز لتفتحها حتى دون إنترنت.')}</p>
      </div>
    </main>
  );
}
