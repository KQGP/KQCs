'use client';
import Link from 'next/link';
import { useLang, LangToggle } from '@/components/Lang';

export default function Home() {
  const { t } = useLang();
  return (
    <main className="grid min-h-screen place-items-center bg-ink p-6 text-white">
      <div className="w-full max-w-sm space-y-6 text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-accent/60 bg-brand text-3xl font-bold">K</div>
        <div><h1 className="text-3xl font-bold tracking-tight">{t('KQCs', 'KQCs')}</h1><p className="mt-2 text-sm text-white/60">{t('Digital prepaid credit for your guests, spent at your partner merchants.', 'رصيد رقمي مسبق الدفع لضيوفك، يُنفق لدى التجار الشركاء.')}</p></div>
        <div className="space-y-3">
          <Link href="/login" className="btn w-full !bg-white !py-3 !text-ink hover:!bg-white/90">{t('Staff sign in', 'دخول الموظفين')}</Link>
          <Link href="/cashier" className="btn-ghost w-full !border-white/25 !bg-transparent !py-3 !text-white hover:!bg-white/10">{t('Merchant cashier', 'كاشير التاجر')}</Link>
        </div>
        <LangToggle />
      </div>
    </main>
  );
}
