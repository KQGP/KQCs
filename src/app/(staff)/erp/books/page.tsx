'use client';
import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useLang } from '@/components/Lang';
import { useMe } from '@/components/AppShell';
import { DataTable, type Col } from '@/components/DataTable';
import { DateRange } from '@/components/DateRange';
import { Badge, BusyButton, Field, Modal, PageHeader, Skeleton, useUI } from '@/components/ui';
import { addDays, api, money, riyadhToday } from '@/lib/client';
import { useLive } from '@/lib/live';

type Acc = { code: string; name_en: string; name_ar: string; type: string; control: boolean };
type Amt = Acc & { amount: string; debit: string; credit: string };
type Line = { id: string; number: number; date: string; memo: string; source: string; by: string; reversed: boolean; account: string; debit: string; credit: string; party: string | null; balance?: string };
type Res = { accounts: Acc[]; lockDate: string | null; rows?: (Line & Amt)[]; sections?: Record<string, Amt[]>; profit?: string; assets?: string; claims?: string; debit?: string; credit?: string; opening?: string; closing?: string; truncated?: boolean; checks?: { key: string; bad: number }[] };
type Tab = 'journal' | 'ledger' | 'trial' | 'income' | 'balance' | 'checks';
const blank = () => ({ account: '', debit: '', credit: '' });

export default function Books() {
  const { t, lang } = useLang();
  const { toast, confirm } = useUI();
  const admin = useMe()?.role === 'ADMIN';
  const today = riyadhToday();
  const [tab, setTab] = useState<Tab>('journal');
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const [account, setAccount] = useState('1000');
  const [loaded, setLoaded] = useState<{ url: string; data: Res } | null>(null);
  const [meta, setMeta] = useState<{ accounts: Acc[]; lockDate: string | null }>({ accounts: [], lockDate: null });
  const [entry, setEntry] = useState<{ date: string; memo: string; lines: ReturnType<typeof blank>[] } | null>(null);
  const [acct, setAcct] = useState<{ code: string; name: string; type: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const query = `report=${tab}&from=${range.from}&to=${range.to}&account=${account}`;
  const url = `/api/accounting/books?${query}`;
  // Only ever draw data that belongs to the report on screen.
  const data = loaded?.url === url ? loaded.data : null;
  const load = useCallback(async () => {
    const r = await api<Res & { error?: string }>(url, { noCache: true });
    if (!r.ok) return toast(r.data.error ?? 'Error', 'bad');
    setLoaded({ url, data: r.data }); setMeta({ accounts: r.data.accounts, lockDate: r.data.lockDate });
  }, [url, toast]);
  useEffect(() => { load(); }, [load]);
  useLive(load);

  const name = (code: string) => { const a = meta.accounts.find((x) => x.code === code); return a ? `${code} · ${lang === 'ar' ? a.name_ar : a.name_en}` : code; };
  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await api('/api/accounting/books', { body });
    setBusy(false);
    if (!r.ok) { toast(r.data.error, 'bad'); return false; }
    toast(done); load(); return true;
  }
  const num = (v: string) => <span className="tabular-nums">{Number(v) ? money(v) : '—'}</span>;

  const lineCols: Col<Line>[] = [
    { header: t('Entry', 'القيد'), primary: true, cell: (l) => <span><b className="font-mono">#{l.number}</b> <span className="text-ink/50" dir="ltr">{l.date}</span></span> },
    ...(tab === 'journal' ? [{ header: t('Account', 'الحساب'), cell: (l: Line) => <span className="whitespace-nowrap">{name(l.account)}</span> }] : []),
    { header: t('Description', 'البيان'), cell: (l) => <span>{l.memo}{l.party && <span className="block text-xs text-ink/50">{l.party}</span>}{l.reversed && <Badge tone="muted">{t('Reversed', 'معكوس')}</Badge>}</span> },
    { header: t('Debit', 'مدين'), end: true, cell: (l) => num(l.debit) },
    { header: t('Credit', 'دائن'), end: true, cell: (l) => num(l.credit) },
    ...(tab === 'ledger' ? [{ header: t('Balance', 'الرصيد'), end: true, cell: (l: Line) => <b className="tabular-nums">{money(l.balance!)}</b> }] : []),
    ...(tab === 'journal' ? [{ header: '', actions: true, cell: (l: Line) => l.source === 'MANUAL' && !l.reversed ? <button className="btn-ghost btn-sm" onClick={async () => { if (await confirm({ title: t('Reverse this entry?', 'عكس هذا القيد؟'), message: `#${l.number} · ${l.memo}`, confirmText: t('Reverse', 'عكس'), danger: true })) send({ action: 'reverse', id: l.id }, t('Reversed', 'تم العكس')); }}><RotateCcw size={13} />{t('Reverse', 'عكس')}</button> : null }] : [])
  ];
  const trialCols: Col<Amt>[] = [
    { header: t('Account', 'الحساب'), primary: true, cell: (a) => name(a.code) },
    { header: t('Debit', 'مدين'), end: true, cell: (a) => num(a.debit) },
    { header: t('Credit', 'دائن'), end: true, cell: (a) => num(a.credit) }
  ];
  const total = (label: string, value: string) => <div className="flex justify-between gap-4 border-t border-ink/10 px-4 py-3 font-bold"><span>{label}</span><span className="tabular-nums">{money(value)} SAR</span></div>;
  const titles: Record<string, string> = { REVENUE: t('Revenue', 'الإيرادات'), EXPENSE: t('Expenses', 'المصروفات'), ASSET: t('Assets', 'الأصول'), LIABILITY: t('Liabilities', 'الخصوم'), EQUITY: t('Equity', 'حقوق الملكية') };
  const checkText: Record<string, string> = {
    balanced: t('Every journal entry balances', 'كل قيد متوازن'), posted: t('Every charge and reversal is journalled', 'كل عملية وعكسها لها قيد'),
    partners: t('Partner payables match partner balances', 'ذمم الشركاء تطابق أرصدتهم'), receivable: t('Receivables match unpaid invoices', 'الذمم المدينة تطابق الفواتير غير المدفوعة'),
    unbilled: t('Unbilled account matches purchases not yet invoiced', 'غير المفوتر يطابق المشتريات غير المفوترة'), coupons: t('Coupon balances match their history', 'أرصدة القسائم تطابق سجلها')
  };
  const tabs: [Tab, string][] = [['journal', t('Journal', 'اليومية')], ['ledger', t('General ledger', 'الأستاذ العام')], ['trial', t('Trial balance', 'ميزان المراجعة')], ['income', t('Income statement', 'قائمة الدخل')], ['balance', t('Balance sheet', 'الميزانية')], ['checks', t('Checks', 'المطابقة')]];
  const sum = (k: 'debit' | 'credit') => (entry?.lines ?? []).reduce((s, l) => s + Math.round((Number(l[k]) || 0) * 100), 0) / 100;
  const setLine = (i: number, p: Partial<ReturnType<typeof blank>>) => setEntry((e) => e && { ...e, lines: e.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });

  return (
    <>
      <PageHeader title={t('Books', 'الدفاتر المحاسبية')} subtitle={t('Double-entry journal, ledger and financial statements. Entries are posted automatically and are never edited.', 'قيد مزدوج: اليومية والأستاذ والقوائم المالية. تُسجَّل القيود آلياً ولا تُعدَّل.')}
        actions={<><button className="btn-ghost" onClick={() => setAcct({ code: '', name: '', type: 'EXPENSE' })}>{t('New account', 'حساب جديد')}</button><button className="btn" onClick={() => setEntry({ date: today, memo: '', lines: [blank(), blank()] })}><Plus size={16} />{t('Manual entry', 'قيد يدوي')}</button></>} />
      <div className="no-print flex flex-wrap gap-2">{tabs.map(([k, l]) => <button key={k} className={`btn-sm ${tab === k ? 'btn' : 'btn-ghost'}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab !== 'checks' && <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />}
      {(tab === 'trial' || tab === 'balance') && <p className="text-sm text-ink/60">{t('Balances as of', 'الأرصدة حتى تاريخ')} <b dir="ltr">{range.to}</b></p>}
      {tab === 'ledger' && <select className="input !w-auto" aria-label={t('Account', 'الحساب')} value={account} onChange={(e) => setAccount(e.target.value)}>{meta.accounts.map((a) => <option key={a.code} value={a.code}>{name(a.code)}</option>)}</select>}

      <div className="card !p-0">
        {!data ? <div className="space-y-3 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-7" />)}</div>
          : tab === 'journal' || tab === 'ledger' ? (<>
            {tab === 'ledger' && total(t('Opening balance', 'الرصيد الافتتاحي'), data.opening!)}
            <DataTable rows={data.rows as Line[]} cols={lineCols} rowKey={(l) => `${l.id}${l.account}${l.debit}${l.credit}${l.party}`} empty={t('No entries in this period.', 'لا توجد قيود في هذه الفترة.')} />
            {tab === 'ledger' && total(t('Closing balance', 'الرصيد الختامي'), data.closing!)}
            {data.truncated && <p className="p-4 text-sm text-warn">{t('Only the first 1000 lines are shown. Download CSV for all of them.', 'تظهر أول 1000 سطر فقط. نزّل CSV للجميع.')}</p>}
          </>) : tab === 'trial' ? (<>
            <DataTable rows={data.rows as Amt[]} cols={trialCols} rowKey={(a) => a.code} empty={t('No entries yet.', 'لا توجد قيود بعد.')} />
            {total(t('Total debit', 'إجمالي المدين'), data.debit!)}{total(t('Total credit', 'إجمالي الدائن'), data.credit!)}
          </>) : tab === 'checks' ? (
            <ul className="divide-y divide-ink/10">{data.checks!.map((c) => <li key={c.key} className="flex items-center justify-between gap-3 p-4"><span>{checkText[c.key]}</span><Badge tone={c.bad ? 'bad' : 'ok'}>{c.bad ? `${c.bad} ${t('differences', 'فروقات')}` : t('OK', 'سليم')}</Badge></li>)}</ul>
          ) : (<>
            {Object.entries(data.sections!).map(([k, rows]) => (
              <section key={k} className="border-b border-ink/10 p-4"><h2 className="mb-2 font-bold">{titles[k]}</h2>
                {rows.length === 0 ? <p className="text-sm text-ink/50">—</p> : rows.map((a) => <div key={a.code} className="flex justify-between gap-4 py-1 text-sm"><span>{name(a.code)}</span><span className="tabular-nums">{money(a.amount)}</span></div>)}
              </section>))}
            {tab === 'income' ? total(t('Net profit', 'صافي الربح'), data.profit!) : (<>{total(t('Current earnings', 'أرباح الفترة'), data.profit!)}{total(t('Total assets', 'إجمالي الأصول'), data.assets!)}{total(t('Liabilities + equity', 'الخصوم + حقوق الملكية'), data.claims!)}</>)}
          </>)}
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        {(tab === 'journal' || tab === 'ledger' || tab === 'trial') ? <a className="btn-ghost btn-sm" href={`${url}&format=csv`}><Download size={14} />CSV</a> : <button className="btn-ghost btn-sm" onClick={() => window.print()}>{t('Print / PDF', 'طباعة / PDF')}</button>}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-ink/60">{meta.lockDate ? `${t('Closed up to', 'مقفل حتى')} ${meta.lockDate}` : t('No period is closed', 'لا توجد فترة مقفلة')}</span>
          {admin && <input type="date" className="input !w-auto !py-1.5" aria-label={t('Close books up to', 'إقفال الدفاتر حتى')} max={addDays(today, -1)} value={meta.lockDate ?? ''} onChange={async (e) => {
            const date = e.target.value;
            if (await confirm({ title: date ? t('Close the books?', 'إقفال الدفاتر؟') : t('Reopen the books?', 'إعادة فتح الدفاتر؟'), message: date || '', confirmText: t('Confirm', 'تأكيد') })) send({ action: 'lock', date }, t('Saved', 'تم الحفظ'));
          }} />}
        </div>
      </div>

      {entry && (
        <Modal title={t('Manual journal entry', 'قيد يومية يدوي')} onClose={() => setEntry(null)}>
          <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await send({ action: 'entry', ...entry }, t('Posted', 'تم الترحيل'))) setEntry(null); }}>
            <Field label={t('Date', 'التاريخ')}><input type="date" className="input" required max={today} value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} /></Field>
            <Field label={t('Description', 'البيان')}><input className="input" required value={entry.memo} onChange={(e) => setEntry({ ...entry, memo: e.target.value })} /></Field>
            {entry.lines.map((l, i) => (
              <div key={i} className="space-y-1 rounded-xl bg-ink/[.04] p-2">
                <div className="flex gap-1"><select className="input" required aria-label={t('Account', 'الحساب')} value={l.account} onChange={(e) => setLine(i, { account: e.target.value })}><option value="" disabled>{t('Account…', 'الحساب…')}</option>{meta.accounts.filter((a) => !a.control).map((a) => <option key={a.code} value={a.code}>{name(a.code)}</option>)}</select>
                  {entry.lines.length > 2 && <button type="button" className="btn-ghost btn-sm" aria-label={t('Remove line', 'حذف السطر')} onClick={() => setEntry({ ...entry, lines: entry.lines.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>}</div>
                <div className="grid grid-cols-2 gap-1">
                  <input className="input" inputMode="decimal" placeholder={t('Debit', 'مدين')} value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: '' })} />
                  <input className="input" inputMode="decimal" placeholder={t('Credit', 'دائن')} value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: '' })} />
                </div>
              </div>))}
            <button type="button" className="btn-ghost btn-sm" onClick={() => setEntry({ ...entry, lines: [...entry.lines, blank()] })}><Plus size={13} />{t('Add line', 'إضافة سطر')}</button>
            <p className={`text-sm font-medium ${sum('debit') === sum('credit') ? 'text-ok' : 'text-bad'}`}>{t('Debit', 'مدين')} {money(sum('debit'))} · {t('Credit', 'دائن')} {money(sum('credit'))}</p>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setEntry(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy} disabled={!sum('debit') || sum('debit') !== sum('credit')}>{t('Post entry', 'ترحيل القيد')}</BusyButton></div>
          </form>
        </Modal>
      )}
      {acct && (
        <Modal title={t('New account', 'حساب جديد')} onClose={() => setAcct(null)}>
          <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await send({ action: 'account', ...acct }, t('Saved', 'تم الحفظ'))) setAcct(null); }}>
            <Field label={t('Code (4 digits)', 'الرمز (4 أرقام)')}><input className="input" required pattern="[0-9]{4}" value={acct.code} onChange={(e) => setAcct({ ...acct, code: e.target.value })} /></Field>
            <Field label={t('Name', 'الاسم')}><input className="input" required value={acct.name} onChange={(e) => setAcct({ ...acct, name: e.target.value })} /></Field>
            <Field label={t('Type', 'النوع')}><select className="input" value={acct.type} onChange={(e) => setAcct({ ...acct, type: e.target.value })}>{Object.entries(titles).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setAcct(null)}>{t('Cancel', 'إلغاء')}</button><BusyButton busy={busy}>{t('Save', 'حفظ')}</BusyButton></div>
          </form>
        </Modal>
      )}
    </>
  );
}
