'use client';
import Link from 'next/link';
import { Smartphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLang, LangToggle } from '@/components/Lang';
import type { MyCard } from '@/lib/customer-device';

export default function CardList({ cards }: { cards: MyCard[] }) {
  const { t, lang } = useLang();
  const router = useRouter();
  async function remove(walletId: string) {
    if (!window.confirm(t('Remove this coupon from this phone? Opening its link again saves it again.', 'إزالة القسيمة من هذا الهاتف؟ فتح رابطها مرة أخرى يحفظها من جديد.'))) return;
    await fetch('/api/wallet/link', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ walletId }) });
    router.refresh();
  }
  return (
    <main className="min-h-[100dvh] bg-ink p-4">
      <div className="mx-auto w-full max-w-sm space-y-3">
        <div className="flex items-center justify-between text-white"><h1 className="text-xl font-bold">{t('My coupons', 'قسائمي')}</h1><LangToggle /></div>
        {cards.length === 0 && <p className="rounded-2xl bg-white p-6 text-center text-sm">{t('No active cards on this phone. Open a card link to save it here.', 'لا توجد قسائم نشطة على هذا الهاتف. افتح رابط القسيمة لحفظها هنا.')}</p>}
        {cards.map((c) => (
          <section key={c.id} className="rounded-2xl bg-white p-4">
            <Link href={`/pass/${c.token}`} className="block">
              <div className="truncate text-xs text-ink/50">{c.company} · {c.room}</div>
              <div className="flex items-center gap-2"><span className="truncate font-bold">{c.guest}</span><span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-ink/5 px-2 py-0.5 text-xs text-ink/60" title={t('Devices that have this card saved', 'الأجهزة التي حفظت هذه القسيمة')}><Smartphone size={11} />{c.phones}</span></div>
              <div className="text-3xl font-bold tabular-nums" dir="ltr">{c.balance} <span className="text-base text-ink/50">SAR</span></div>
              <div className="text-xs text-ink/60">{c.stopped ? t('Stopped for now', 'موقوفة حالياً') : `${t('Valid until', 'صالحة حتى')} ${new Date(c.expiresAt).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeZone: 'Asia/Riyadh' })}`}</div>
            </Link>
            <button className="mt-2 text-xs text-ink/50 underline" onClick={() => remove(c.id)}>{t('Remove from this phone', 'إزالة من هذا الهاتف')}</button>
          </section>
        ))}
      </div>
    </main>
  );
}
