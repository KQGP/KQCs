'use client';
import { useEffect, useState } from 'react';
import { CountUp } from '@/components/ui';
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
  const [myCards, setMyCards] = useState(0);
  const [phones, setPhones] = useState(0);
  // Remember this card on this phone (done by script, so link previews never "save" anything).
  useEffect(() => {
    fetch('/api/wallet/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then((r) => r.json()).then((j) => { setMyCards(j.count ?? 0); setPhones(j.phones ?? 0); }).catch(() => {});
  }, [token]);
  useEffect(() => { QRCode.toDataURL(qrValue, { width: 720, margin: 2, errorCorrectionLevel: 'M' }).then(setQr); }, [qrValue]);
  useEffect(() => {
    let busy = false;
    const poll = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const r = await fetch(`/api/passes/${token}/state`, { cache: 'no-store' });
        if (r.ok) {
          const next = await r.json();
          setS(next);
          setPhones(next.phones);
        } else if (r.status === 404) window.location.reload(); // reception replaced this QR
      } catch { /* offline: try again */ }
      busy = false;
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    const a = setInterval(poll, 2000), b = setInterval(() => tick((n) => n + 1), 30000);
    return () => { document.removeEventListener('visibilitychange', onVisible); clearInterval(a); clearInterval(b); };
  }, [token]);
  const dead = s.status !== 'ACTIVE';

  return (
    <main className="flex min-h-[100dvh] flex-col justify-center bg-ink p-3">
      <div className="mx-auto w-full max-w-[max(17rem,min(24rem,calc(100dvh-13rem)))] space-y-2">
        <div className="flex items-center justify-between text-white">
          <span className="flex items-center gap-2 font-bold"><span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/60 bg-brand">{org.slice(0, 1)}</span>{org}</span>
          <LangToggle />
        </div>

        <section className="flex aspect-square flex-col overflow-hidden rounded-[2rem] bg-white shadow-xl">
          <div className="shine overflow-hidden bg-brand px-5 py-3 text-white">
            <div className="truncate text-xs text-white/70">{company}</div>
            <div className="truncate font-bold">{guest}</div>
            <div className="text-3xl font-bold tabular-nums" aria-label={`${t('Balance', 'الرصيد')} ${s.balance} SAR`}><CountUp value={s.balance} /><span className="ms-2 text-lg font-medium text-white/70">SAR</span></div>
            <div className="text-xs text-white/80">{dead ? (s.status === 'SUSPENDED' ? (s.stopReason === 'CANCELLED' ? t('This coupon was cancelled', 'تم إلغاء هذه القسيمة') : t('This coupon is stopped for now. Please contact reception.', 'هذه القسيمة موقوفة حالياً. يرجى مراجعة الاستقبال.')) : t('This coupon has expired', 'انتهت صلاحية هذه القسيمة')) : `${t('Expires in', 'تنتهي خلال')} ${countdown(s.expiresAt, t)}`}</div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col items-center p-2 text-center">
            <div className={`relative min-h-0 w-full flex-1 ${dead ? 'opacity-25' : ''}`}>{qr && /* eslint-disable-next-line @next/next/no-img-element */ <img src={qr} alt="QR code" className="absolute inset-0 h-full w-full object-contain" />}</div>
            <p className="text-xs font-medium">{t('Show this code to the cashier', 'أظهر هذا الرمز للكاشير')}</p>
          </div>
        </section>

            <div className="flex gap-2">
              {walletEnabled && !dead && <a href={`/api/passes/${token}/google`} className="btn flex-1 !bg-white !text-ink">{t('Add to Google Wallet', 'أضف إلى Google Wallet')}</a>}
              {qr && <a href={qr} download="kqcs-coupon.png" className="btn-ghost flex-1"><Download size={14} />{t('Save QR image', 'حفظ صورة الرمز')}</a>}
            </div>

        {phones > 0 && <p className="px-4 text-center text-xs text-white/70">{t('Devices that have this card saved', 'الأجهزة التي حفظت هذه القسيمة')}: <b>{phones}</b></p>}
        {myCards > 0 && <a href="/cards" className="block rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white">{t('All my coupons on this phone', 'كل قسائمي على هذا الهاتف')} ({myCards})</a>}

        <details className="rounded-2xl bg-white/10 px-4 py-2.5 text-sm text-white">
          <summary className="cursor-pointer font-medium">{t('Your coupon', 'قسيمتك')}</summary>
          <dl className="mt-2 space-y-1.5">
            {([[t('Guest', 'الضيف'), guest], [t('Company', 'الشركة'), company], [t('ID', 'الهوية'), room], [t('Valid until', 'صالحة حتى'), new Date(s.expiresAt).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' })]] as [string, string][]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-white/60">{k}</dt><dd className="text-end font-medium">{v}</dd></div>
            ))}
          </dl>
        </details>

        {s.history.length > 0 && (
          <details className="rounded-2xl bg-white/10 px-4 py-2.5 text-white">
            <summary className="cursor-pointer text-sm font-medium">{t('Recent purchases', 'آخر المشتريات')}</summary>
            <ul className="divide-y divide-white/10 text-sm">
              {s.history.map((x) => (
                <li key={x.id} className="flex items-center justify-between py-2">
                  <div><div className="font-medium">{x.restaurant}{x.cancelled && <span className="ms-2 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase">{t('Cancelled', 'ملغاة')}</span>}</div><div className="text-xs text-white/50">{new Date(x.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</div></div>
                  <div className={`font-bold tabular-nums ${x.cancelled ? 'text-white/40 line-through' : ''}`}>−{x.amount}</div>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="text-center text-xs text-white/40">{t('Tip: save the QR image so it opens even without internet.', 'نصيحة: احفظ صورة الرمز لتفتحها حتى دون إنترنت.')}</p>
      </div>
    </main>
  );
}
