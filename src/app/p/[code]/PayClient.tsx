'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLang, LangToggle } from '@/components/Lang';
import type { MyCard } from '@/lib/customer-device';

type Props = { code: string; amount: string; merchant: string; state: 'OPEN' | 'MINE' | 'PAID' | 'CLOSED'; cards: MyCard[] };

export default function PayClient({ code, amount, merchant, state, cards }: Props) {
  const { t } = useLang();
  const router = useRouter();
  const payable = cards.filter((c) => !c.stopped && Number(c.balance) >= Number(amount));
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ balance: string } | null>(null);
  const [link, setLink] = useState('');
  const selected = payable.find((c) => c.id === chosen) ?? payable[0];

  async function pay() {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/p/${code}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ walletId: selected.id }) });
      const j = await r.json().catch(() => ({}));
      if (j.status === 'APPROVED') setDone({ balance: j.balanceAfter });
      else { setError(j.reason ?? j.error ?? t('Not paid. Try again.', 'لم يتم الدفع. حاول مرة أخرى.')); router.refresh(); }
    } catch {
      setError(t('No connection. Tap again, you are charged only once.', 'لا يوجد اتصال. اضغط مرة أخرى، يتم الخصم مرة واحدة فقط.'));
    }
    setBusy(false);
  }

  async function addCard(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const r = await fetch('/api/wallet/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: link }) });
    const j = await r.json().catch(() => ({}));
    if (j.saved) { setLink(''); router.refresh(); } else setError(t('That card link is not valid any more.', 'رابط البطاقة هذا لم يعد صالحاً.'));
  }

  const success = done || state === 'MINE';
  return (
    <main className={`flex min-h-[100dvh] flex-col justify-center p-4 ${success ? 'bg-ok' : 'bg-ink'}`}>
      <div className="mx-auto w-full max-w-sm space-y-3">
        <div className="flex justify-end"><LangToggle /></div>
        <section className="rounded-3xl bg-white p-6 text-center shadow-xl">
          <div className="text-sm text-ink/60">{merchant}</div>
          <div className="text-5xl font-extrabold tabular-nums" dir="ltr">{amount} <span className="text-xl text-ink/50">SAR</span></div>

          {success ? (
            <div role="status" className="mt-4">
              <div className="text-5xl text-ok">✓</div>
              <div className="text-2xl font-bold">{t('Paid', 'تم الدفع')}</div>
              {done && <div className="text-ink/60">{t('Remaining', 'المتبقي')}: <b dir="ltr">{done.balance} SAR</b></div>}
            </div>
          ) : state !== 'OPEN' ? (
            <p className="mt-4 font-semibold">{state === 'PAID' ? t('This payment was already made.', 'تم هذا الدفع مسبقاً.') : t('This payment link has expired. Ask the cashier for a new one.', 'انتهت صلاحية رابط الدفع. اطلب رابطاً جديداً من الكاشير.')}</p>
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
                        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.guest}</span><span className="block truncate text-xs text-ink/50">{c.company} · {c.room}{c.stopped ? ` · ${t('Stopped', 'موقوفة')}` : !ok ? ` · ${t('Not enough balance', 'الرصيد غير كافٍ')}` : ''}</span></span>
                        <b className="tabular-nums" dir="ltr">{c.balance}</b>
                      </label>
                    );
                  })}
                </fieldset>
              )}
              {selected && <button className="btn btn-lg mt-4 w-full" disabled={busy} onClick={pay}>{busy ? '…' : t(`Confirm payment of ${amount} SAR`, `تأكيد دفع ${amount} ريال`)}</button>}
              {!selected && (
                <form onSubmit={addCard} className="mt-4 space-y-2 text-start">
                  <p className="text-sm">{cards.length ? t('None of your cards can pay this amount. You can add another card.', 'لا توجد بطاقة تكفي لهذا المبلغ. يمكنك إضافة بطاقة أخرى.') : t('No card is saved in this browser yet. Open your card link here once, or paste it below.', 'لا توجد بطاقة محفوظة في هذا المتصفح. افتح رابط بطاقتك هنا مرة واحدة أو الصقه أدناه.')}</p>
                  <input className="input" dir="ltr" required placeholder="https://…/pass/…" value={link} onChange={(e) => setLink(e.target.value)} />
                  <button className="btn w-full">{t('Add card', 'إضافة البطاقة')}</button>
                </form>
              )}
            </>
          )}
          {error && <p role="alert" className="mt-3 rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad">{error}</p>}
        </section>
        <Link href="/cards" className="block text-center text-sm text-white underline">{t('My cards', 'بطاقاتي')}</Link>
      </div>
    </main>
  );
}
