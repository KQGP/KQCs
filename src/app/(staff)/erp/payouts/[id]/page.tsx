'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Printer } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { Letterhead, Meta, type Issuer } from '@/components/Doc';
import { Skeleton } from '@/components/ui';
import { api, money, payNo } from '@/lib/client';

type V = { issuer: Issuer; number: number; at: string; amount: string; note: string | null; by: string | null; voidedAt: string | null; voidReason: string | null; restaurant: { name: string; code: string | null } };

export default function Voucher() {
  const { t, lang } = useLang();
  const { id } = useParams<{ id: string }>();
  const [v, setV] = useState<V | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => { api(`/api/accounting/payouts/${id}`).then((r) => (r.ok ? setV(r.data) : setMissing(true))); }, [id]);
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  if (missing) return <div className="card py-12 text-center">{t('Voucher not found.', 'السند غير موجود.')} <Link className="text-brand underline" href="/erp/payouts">{t('Back', 'رجوع')}</Link></div>;
  if (!v) return <div className="card space-y-3"><Skeleton className="h-14" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>;
  return (
    <>
      <div className="no-print flex items-center justify-between gap-2">
        <Link href="/erp/payouts" className="btn-ghost btn-sm"><ArrowLeft size={14} className="rtl:rotate-180" />{t('Payouts', 'المدفوعات')}</Link>
        <button className="btn-ghost" onClick={() => window.print()}><Printer size={16} />{t('Print / PDF', 'طباعة / PDF')}</button>
      </div>
      <article className="doc card mx-auto w-full max-w-2xl space-y-6 !p-6 sm:!p-10">
        <Letterhead issuer={v.issuer} title={t('Payment voucher', 'سند صرف')} number={payNo(v.number)} stamp={v.voidedAt ? t('Void', 'ملغاة') : undefined} tone={v.voidedAt ? 'bad' : 'ok'} />
        {v.voidedAt && <p className="text-sm text-bad">{t('Voided', 'أُلغيت')}: {v.voidReason}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Meta label={t('Paid to', 'صُرف إلى')}>{v.restaurant.name}{v.restaurant.code && <span className="block text-xs font-normal text-ink/60">ID {v.restaurant.code}</span>}</Meta>
          <Meta label={t('Date', 'التاريخ')}>{new Date(v.at).toLocaleString(loc, { dateStyle: 'long', timeStyle: 'short' })}</Meta>
        </div>
        <div className="rounded-xl border-2 border-ink p-5 text-center"><div className="text-xs font-semibold uppercase tracking-widest text-ink/50">{t('Amount paid', 'المبلغ المصروف')}</div><div className="mt-1 text-4xl font-bold tabular-nums">{money(v.amount)} <span className="text-lg font-medium">SAR</span></div></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Meta label={t('Reference / note', 'المرجع / ملاحظة')}>{v.note || '—'}</Meta>
          <Meta label={t('Prepared by', 'أعده')}>{v.by ?? '—'}</Meta>
        </div>
        <p className="text-sm text-ink/70">{t('Payment for purchases made by our guests under the prepaid-credit programme.', 'دفعة مقابل مشتريات ضيوفنا ضمن برنامج الرصيد المسبق الدفع.')}</p>
        <div className="grid grid-cols-2 gap-10 pt-10 text-center text-xs text-ink/60">
          <div className="border-t border-ink pt-2">{t('Prepared by', 'أعده')}</div><div className="border-t border-ink pt-2">{t('Received by (name / signature)', 'المستلم (الاسم / التوقيع)')}</div>
        </div>
      </article>
    </>
  );
}
