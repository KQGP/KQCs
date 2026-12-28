'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, FileText } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { PaymentModal, type PayTarget } from '@/components/PaymentModal';
import { Badge, PageHeader, Stat } from '@/components/ui';
import { api, getCached, money, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';

type A = { id: string; name: string; active: boolean; balance: string; closedTo: string | null };
type Data = { companies: A[]; partners: A[] };

export default function Accounts() {
  const { t } = useLang();
  const [data, setData] = useState<Data | null>(() => getCached<Data>('/api/accounts'));
  const [pay, setPay] = useState<PayTarget | null>(null);
  const load = useCallback(async () => { const r = await api<Data>('/api/accounts'); if (r.ok) setData(r.data); }, []);
  useEffect(() => { load(); }, [load]);
  useRefetchOnFocus(load);
  useLive(load);

  const total = (rows?: A[]) => (rows ? money(rows.reduce((s, a) => s + Math.round(Number(a.balance) * 100), 0) / 100) : null);
  const table = (kind: PayTarget['kind'], title: string, rows: A[] | undefined, empty: string) => {
    const cols: Col<A>[] = [
      { header: kind === 'company' ? t('Company', 'الشركة') : t('Partner', 'الشريك'), primary: true, cell: (a) => <span><Link className="font-semibold text-brand hover:underline" href={`/accounts/${kind}/${a.id}`}>{a.name}</Link> {!a.active && <Badge tone="bad">{t('Disabled', 'معطل')}</Badge>}</span> },
      { header: t('Balance due (SAR)', 'الرصيد المستحق (ريال)'), cell: (a) => <b className="text-lg tabular-nums">{money(a.balance)}</b> },
      { header: t('Settled up to', 'مسوّى حتى'), cell: (a) => <span dir="ltr">{a.closedTo ?? '—'}</span> },
      { header: '', actions: true, cell: (a) => (<>
        <Link className="btn-ghost btn-sm" href={`/accounts/${kind}/${a.id}`}><FileText size={13} />{t('Statement', 'كشف الحساب')}</Link>
        <button className="btn btn-sm" disabled={Number(a.balance) <= 0} onClick={() => setPay({ kind, id: a.id, name: a.name, closedTo: a.closedTo })}><Banknote size={14} />{t('Register payment', 'تسجيل دفعة')}</button>
      </>) }
    ];
    return <section className="card !p-0"><h2 className="border-b border-ink/10 p-4 text-lg font-bold">{title}</h2><DataTable rows={rows ?? null} cols={cols} rowKey={(a) => a.id} empty={empty} /></section>;
  };

  return (
    <>
      <PageHeader title={t('Accounts', 'الحسابات')} subtitle={t('What companies owe you and what you owe partners. Register each payment as you post it in your ERP.', 'ما تدين به الشركات لك وما تدين به للشركاء. سجّل كل دفعة عند ترحيلها في نظام ERP.')} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label={t('Companies owe you', 'المستحق لك على الشركات')} value={total(data?.companies)} unit="SAR" tone="ok" />
        <Stat label={t('You owe partners', 'المستحق عليك للشركاء')} value={total(data?.partners)} unit="SAR" tone="warn" />
      </div>
      {table('company', t('Companies', 'الشركات'), data?.companies, t('No companies yet.', 'لا توجد شركات بعد.'))}
      {table('partner', t('Partners', 'الشركاء'), data?.partners, t('No partners yet.', 'لا يوجد شركاء بعد.'))}
      {pay && <PaymentModal target={pay} onClose={() => setPay(null)} onSaved={load} />}
    </>
  );
}
