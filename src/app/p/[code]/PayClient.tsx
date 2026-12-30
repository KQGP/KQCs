'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLang, LangToggle } from '@/components/Lang';
import type { MyCard } from '@/lib/customer-device';
import { cardLabel } from '@/lib/card-no';

type Props = { code: string; amount: string; merchant: string; state: 'OPEN' | 'MINE' | 'PAID' | 'CLOSED'; cards: MyCard[]; paidAt: string };

export default function PayClient({ code, amount, merchant, state, cards, paidAt }: Props) {
  const { t } = useLang();
  const router = useRouter();
  const payable = cards.filter((c) => !c.stopped && Number(c.balance) >= Number(amount));
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ balance: string } | null>(null);
  const selected = payable.find((c) => c.id === chosen) ?? payable[0];

  // Coming back with Back must show the link's state now, never an old success screen or pay button.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setDone(null); router.refresh(); } };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, [router]);

  async function pay() {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/p/${code}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ walletId: selected.id }) });
      const j = await r.json().catch(() => ({}));
      if (j.status === 'APPROVED' && j.replay) router.refresh(); // paid earlier: show the closed page
      else if (j.status === 'APPROVED') setDone({ balance: j.balanceAfter });
      else { setError(j.reason ?? j.error ?? t('Not paid. Try again.', 'لم يتم الدفع. حاول مرة أخرى.')); router.refresh(); }
    } catch {
      setError(t('No connection. Tap again, you are charged only once.', 'لا يوجد اتصال. اضغط مرة أخرى، يتم الخصم مرة واحدة فقط.'));
    }
    setBusy(false);
  }

  const success = !!done; // the green tick appears only at the moment of paying
  return (
    <main className={`flex min-h-[100dvh] flex-col justify-center p-4 ${success ? 'bg-ok' : 'bg-ink'}`}>
      <div className="mx-auto w-full max-w-sm space-y-3">
        <div className="flex justify-end"><LangToggle /></div>
        <section className="rounded-3xl bg-white p-6 text-center shadow-xl">
          <div className="text-sm text-ink/60">{merchant}</div>
          <div className="text-5xl font-extrabold tabular-nums" dir="ltr">{amount} <span className="text-xl text-ink/50">SAR</span></div>

          {success ? (
            <div role="status" className="mt-4">
              <div className="tick mx-auto grid h-20 w-20 place-items-center rounded-full bg-ok text-5xl text-white">✓</div>
              <div className="text-2xl font-bold">{t('Paid', 'تم الدفع')}</div>
              {done && <div className="text-ink/60">{t('Remaining', 'المتبقي')}: <b dir="ltr">{done.balance} SAR</b></div>}
            </div>
          ) : state === 'MINE' ? (
            <div className="mt-4">
              <p className="font-semibold">{t('Already paid. This link is closed.', 'تم الدفع مسبقاً. هذا الرابط مغلق.')}</p>
              <p className="text-sm text-ink/60" dir="ltr">{paidAt}</p>
            </div>
          ) : state !== 'OPEN' ? (
            <p className="mt-4 font-semibold">{state === 'PAID' ? t('Already paid. This link is closed.', 'تم الدفع مسبقاً. هذا الرابط مغلق.') : t('This payment link is closed. Ask the cashier for a new one.', 'رابط الدفع مغلق. اطلب رابطاً جديداً من الكاشير.')}</p>
          ) : (
            <>
              {cards.length > 0 && (
                <fieldset className="mt-4 space-y-2 text-start">
                  <legend className="mb-1 text-xs font-semibold text-ink/50">{t('Pay with', 'الدفع بواسطة')}</legend>
                  {cards.map((c) => {
                    const ok = payable.includes(c);
                    return (
                      <label key={c.id} className={`flex items-center gap-3 rounded-2xl border p-3 ${selected?.id === c.id ? 'border-brand bg-brand/5' : 'border-ink/15'} ${ok ? '' : 'opacity-50'}`}>
                        <input type="radio" name="card" className="h-4 w-4 accent-brand" disabled={!ok} checked={selected?.id === c.id} onChange={() => setChosen(c.id)} />
                        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.guest}</span><span className="block truncate text-xs text-ink/50">{cardLabel(c.cardNo)} · {c.company} · {c.room}{c.stopped ? ` · ${t('Stopped', 'موقوفة')}` : !ok ? ` · ${t('Not enough balance', 'الرصيد غير كافٍ')}` : ''}</span></span>
                        <b className="tabular-nums" dir="ltr">{c.balance}</b>
                      </label>
                    );
                  })}
                </fieldset>
              )}
              {selected && <button className="btn btn-lg mt-4 w-full" disabled={busy} onClick={pay}>{busy ? '…' : t(`Confirm payment of ${amount} SAR`, `تأكيد دفع ${amount} ريال`)}</button>}
              {!selected && <p className="mt-4 text-sm font-semibold">{cards.every((c) => c.stopped) && cards.length ? t('Your coupons are stopped. Contact the front desk.', 'قسائمك موقوفة. تواصل مع الاستقبال.') : cards.length ? t('None of your coupons has enough balance for this payment.', 'لا توجد قسيمة برصيد كافٍ لهذا الدفع.') : t('No coupon is saved in this browser. Open your coupon link here once, then tap again.', 'لا توجد قسيمة محفوظة في هذا المتصفح. افتح رابط قسيمتك هنا مرة واحدة ثم المس الجهاز مجدداً.')}</p>}
            </>
          )}
          {error && <p role="alert" className="mt-3 rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{error}</p>}
        </section>
        <Link href="/cards" className="block text-center text-sm text-white underline">{t('My coupons', 'قسائمي')}</Link>
      </div>
    </main>
  );
}
