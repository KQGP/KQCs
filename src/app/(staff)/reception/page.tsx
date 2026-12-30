'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Smartphone, CalendarPlus, ChevronLeft, ChevronRight, PauseCircle, PlayCircle, Plus, RefreshCw, Search, XCircle } from 'lucide-react';
import GuestPicker, { type Guest } from '@/components/GuestPicker';
import SendPanel from '@/components/SendPanel';
import { useDevice } from '@/lib/device';
import { useMe } from '@/components/AppShell';
import { useLang } from '@/components/Lang';
import { DataTable, type Col } from '@/components/DataTable';
import { Badge, BusyButton, Field, Modal, PageHeader, Stat, useUI } from '@/components/ui';
import { api, getCached, money, noLeadingZero, useRefetchOnFocus } from '@/lib/client';
import { useLive } from '@/lib/live';
import { cardLabel } from '@/lib/card-no';

type Co = { id: string; name: string };
type W = { id: string; cardNo: number; guestName: string; roomOrRef: string; company: string; balance: string; initial: string; status: string; stopReason: string | null; phone: string | null; email: string | null; expiresAt: string; phones: number };
type Tx = { id: string; at: string; type: string; amount: string; status: string; restaurant: string | null; reason: string | null; actor: string | null; cancelled: { at: string; by: string | null; creditReturned: boolean } | null };
type Detail = { url: string; wallet: Omit<W, 'initial'> & { initial: string; token: string }; transactions: Tx[] };

const AMOUNTS = [15, 30, 45, 60, 75];
const DAYS = [1, 3, 7, 14, 30];
const DEFAULTS = { amount: '75', days: '7', custom: '' };

export default function Hotel() {
  const { t, lang } = useLang();
  const { confirm, prompt, toast } = useUI();
  const dev = useDevice();
  const me = useMe();
  const loc = lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB';
  const dt = (d: string) => new Date(d).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' });
  const [companies, setCompanies] = useState<Co[] | null>(() => getCached<Co[]>('/api/companies?active=1&lite=1'));
  const [view, setView] = useState<'active' | 'paused' | 'expired' | 'cancelled' | 'all'>('active');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const NO_FILTER = { company: '', dateField: 'created', from: '', to: '', sort: 'newest' };
  const [flt, setFlt] = useState(NO_FILTER);
  const filter = (p: Partial<typeof NO_FILTER>) => { setFlt((x) => ({ ...x, ...p })); setPage(1); };
  const listQs = `status=${view}&q=${encodeURIComponent(q)}&${new URLSearchParams(flt)}`;
  const listUrl = `/api/passes/list?${listQs}&page=${page}`;
  type ListData = { wallets: W[]; count: number; page: number; pages: number; totals: { company: string; passes: number; balance: string }[] };
  const [list, setList] = useState<ListData | null>(() => getCached<ListData>(listUrl));
  const [f, setF] = useState({ companyId: '', guestName: '', roomOrRef: '', phone: '', email: '', note: '', ...DEFAULTS });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ cardNo: number; room: string; id: string; token: string; url: string; qr: string; guest: string; balance: string; expiresAt: string; phone: string | null; email: string | null } | null>(null);
  const [sel, setSel] = useState<Detail | null>(null);
  const [opening, setOpening] = useState(false);
  const [selQr, setSelQr] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const firstRef = useRef(true);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const r = await api<ListData>(listUrl, { signal: ac.signal });
      if (!ac.signal.aborted && r.ok) setList(r.data);
    } catch { /* aborted */ }
  }, [listUrl]);

  useEffect(() => { api('/api/companies?active=1&lite=1').then((r) => r.ok && setCompanies(r.data)); }, []);
  useEffect(() => {
    const cached = getCached<ListData>(listUrl);
    if (cached) setList(cached);
    const delay = !firstRef.current && q ? 250 : 0;
    firstRef.current = false;
    const h = delay > 0 ? setTimeout(() => { void load(); }, delay) : null;
    if (delay === 0) void load();
    const i = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20000);
    return () => { if (h) clearTimeout(h); clearInterval(i); abortRef.current?.abort(); };
  }, [listUrl, q, load]);
  useRefetchOnFocus(load);
  // A payment, top-up or stop made elsewhere updates the list and the open record without reopening it.
  useLive(() => { void load(); if (sel) void refreshRecord(sel.wallet.id); });

  // Sync the card display & NFC tag with the exact barcode shown on screen, and clear when closed or leaving the page.
  const shownKey = issued
    ? `i:${issued.id}:${issued.url}`
    : sel
      ? `s:${sel.wallet.id}:${sel.url}:${sel.wallet.balance}:${sel.wallet.expiresAt}:${sel.wallet.status}`
      : '';
  useEffect(() => {
    if (dev.status !== 'ready') return;
    const dateOnly = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' });
    const card = issued ? { url: issued.url, guest: issued.guest, balance: issued.balance, room: issued.room, expiresAt: dateOnly(issued.expiresAt) }
      : sel ? { url: sel.url, guest: sel.wallet.guestName, balance: sel.wallet.balance, room: sel.wallet.roomOrRef, expiresAt: dateOnly(sel.wallet.expiresAt) } : null;
    if (card) {
      if (dev.autoShow) {
        dev.show({ ...card, org: me?.org ?? '' }).then((r) => {
          if (r && (r.nfc === 'error' || r.nfc === 'too_long')) {
            toast(t('Shown on the display, but the NFC tag could not be written (tag was cleared).', 'عُرضت على الشاشة لكن تعذرت الكتابة على وسم NFC (تم مسحه).'), 'bad');
          }
        }).catch((e) => toast(e instanceof Error ? e.message : 'Display error', 'bad'));
      }
    } else {
      void dev.clear();
    }
  }, [shownKey, dev.status, dev.autoShow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { void dev.clear(); }, [dev.clear]);

  const info = (s: string, reason: string | null): ['ok' | 'muted' | 'bad' | 'warn', string] =>
    s === 'ACTIVE' ? ['ok', t('Active', 'نشطة')] : s === 'EXPIRED' ? ['muted', t('Expired', 'منتهية')] : reason === 'CANCELLED' ? ['bad', t('Cancelled', 'ملغاة')] : reason === 'COMPANY' ? ['warn', t('Stopped (company)', 'موقوفة (الشركة)')] : ['warn', t('Stopped', 'موقوفة')];
  const typeLabel = (x: string) => ({ ISSUANCE: t('Credit added', 'إضافة رصيد'), REDEMPTION: t('Purchase', 'عملية شراء'), EXPIRY_VOID: t('Voided', 'إبطال') } as Record<string, string>)[x] ?? x;
  const shown = list ? list.wallets : null;

  // The guest's saved company. A disabled one clears the box, so the card is not billed to the previous choice.
  const companyFor = (g: Guest, current: string) => !g.companyId ? current : companies?.some((c) => c.id === g.companyId) ? g.companyId : '';

  // Typing a known ID in full (and leaving the box) fills the company without opening the list.
  async function fillCompany() {
    const id = f.roomOrRef.trim();
    if (!id) return;
    const r = await api<Guest[]>(`/api/guests?q=${encodeURIComponent(id)}`, { noCache: true });
    const g = r.ok ? r.data.find((x) => x.idNo === id) : undefined;
    if (g) setF((x) => (x.roomOrRef.trim() === id ? { ...x, companyId: companyFor(g, x.companyId) } : x));
  }

  async function issue(e: React.FormEvent) {
    e.preventDefault();
    const days = Number(f.days);
    if (!f.custom && !(days >= 1 && days <= 365)) return toast(t('Days must be between 1 and 365', 'عدد الأيام بين 1 و 365'), 'bad');
    setBusy(true);
    const body: Record<string, unknown> = { companyId: f.companyId, guestName: f.guestName, roomOrRef: f.roomOrRef, amount: f.amount, phone: f.phone, email: f.email, note: f.note };
    if (f.custom) body.expiresAt = new Date(f.custom).toISOString(); else body.days = days;
    const r = await api('/api/passes/create', { body }); setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    setIssued({ cardNo: r.data.cardNo, room: f.roomOrRef, id: r.data.id, token: r.data.token, url: r.data.url, qr: await QRCode.toDataURL(r.data.url, { width: 420, margin: 1 }), guest: f.guestName, balance: r.data.balance, expiresAt: r.data.expiresAt, phone: r.data.phone, email: r.data.email });
    setF({ companyId: f.companyId, guestName: '', roomOrRef: '', phone: '', email: '', note: '', ...DEFAULTS }); load();
  }

  async function openRecord(id: string) {
    setOpening(true);
    const r = await api<Detail>(`/api/passes/detail?id=${id}`);
    setOpening(false);
    if (!r.ok) return toast(t('Could not open this record', 'تعذر فتح السجل'), 'bad');
    setSelQr(await QRCode.toDataURL(r.data.url, { width: 420, margin: 1 }));
    setSel(r.data);
  }

  async function refreshRecord(id: string) {
    const r = await api<Detail>(`/api/passes/detail?id=${id}`, { noCache: true });
    if (!r.ok) return;
    const qr = await QRCode.toDataURL(r.data.url, { width: 420, margin: 1 });
    setSel((cur) => { if (cur?.wallet.id !== id) return cur; setSelQr(qr); return r.data; }); // ignore if closed meanwhile
  }

  async function act(id: string, action: 'TOPUP' | 'EXTEND' | 'STOP' | 'RESUME' | 'CANCEL' | 'REPLACE_QR', name = '') {
    let amount: string | undefined;
    if (action === 'TOPUP') { const v = await prompt({ title: t('Top up', 'شحن'), label: t('Amount (SAR)', 'المبلغ (ريال)'), inputMode: 'decimal' }); if (!v) return; amount = v; }
    if (action === 'EXTEND') { const v = await prompt({ title: t('Extend expiry', 'تمديد الانتهاء'), label: t('Extra days', 'أيام إضافية'), defaultValue: '1', inputMode: 'numeric' }); if (!v) return; amount = v; }
    if (action === 'STOP' && !(await confirm({ title: t('Stop this coupon?', 'إيقاف هذه القسيمة؟'), message: t('Payments are declined until you resume it. The balance is kept.', 'سيتم رفض الدفع حتى تعيد تشغيلها. يبقى الرصيد كما هو.'), confirmText: t('Stop coupon', 'إيقاف القسيمة') }))) return;
    if (action === 'CANCEL' && !(await confirm({ title: t('Cancel this coupon?', 'إلغاء هذه القسيمة؟'), message: t('The remaining balance is voided for good. To pause a coupon instead, use Stop.', 'يُبطل الرصيد المتبقي نهائياً. لإيقاف مؤقت استخدم "إيقاف".'), confirmText: t('Cancel coupon', 'إلغاء القسيمة'), danger: true }))) return;
    if (action === 'REPLACE_QR' && !(await confirm({ title: t('Replace the QR code?', 'استبدال رمز QR؟'), message: t('A new QR is created and the old one stops working immediately. Share the new link with the guest.', 'سيُنشأ رمز جديد ويتوقف القديم فوراً. شارك الرابط الجديد مع الضيف.'), confirmText: t('Replace QR', 'استبدال الرمز') }))) return;
    setBusy(true);
    const r = await api('/api/passes/adjust', { body: { id, action, amount } });
    setBusy(false);
    if (!r.ok) return toast(r.data.error, 'bad');
    toast(action === 'REPLACE_QR' ? t('New QR created. The old one is disabled.', 'تم إنشاء رمز جديد وتعطيل القديم.') : name ? `${name}: ${t('done', 'تم')}` : t('Done', 'تم'));
    load(); if (sel?.wallet.id === id) openRecord(id);
  }

  const cols: Col<W>[] = [
    { header: t('Guest', 'الضيف'), primary: true, cell: (w) => <div><span className="inline-flex items-center gap-2"><span className="font-mono text-xs text-ink/50" dir="ltr">{cardLabel(w.cardNo)}</span><span className="font-semibold">{w.guestName}</span><span className="inline-flex items-center gap-0.5 rounded-full bg-ink/5 px-2 py-0.5 text-xs text-ink/60" title={t('Devices that have this card saved', 'الأجهزة التي حفظت هذه القسيمة')}><Smartphone size={11} />{w.phones}</span></span><div className="text-xs font-normal text-ink/50">{w.roomOrRef} · {w.company}</div></div> },
    { header: t('Balance', 'الرصيد'), cell: (w) => { const [tone, label] = info(w.status, w.stopReason); return <div><div className="flex flex-wrap items-center justify-end gap-1.5 md:justify-start"><span className="tabular-nums"><b>{w.balance}</b> <span className="text-ink/50">/ {w.initial}</span></span><Badge tone={tone}>{label}</Badge></div><div className="text-xs text-ink/50">{t('Expires', 'ينتهي')}: {dt(w.expiresAt)}</div></div>; } },
    { header: '', actions: true, cell: (w) => w.status === 'ACTIVE'
      ? <button className="btn-ghost btn-sm" onClick={() => act(w.id, 'STOP', w.guestName)}><PauseCircle size={13} />{t('Stop', 'إيقاف')}</button>
      : w.status === 'SUSPENDED' && w.stopReason !== 'CANCELLED'
        ? <button className="btn-ghost btn-sm" onClick={() => act(w.id, 'RESUME', w.guestName)}><PlayCircle size={13} />{t('Resume', 'استئناف')}</button> : null }
  ];

  const selInfo = sel ? info(sel.wallet.status, sel.wallet.stopReason) : null;
  const canAct = sel && sel.wallet.stopReason !== 'CANCELLED';

  return (
    <>
      <PageHeader title={t('Reception', 'الاستقبال')} subtitle={t('Issue coupons and look after guests’ credit.', 'أصدر القسائم وتابع أرصدة الضيوف.')} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={t('Active coupons', 'قسائم نشطة')} value={list ? list.totals.reduce((s, x) => s + x.passes, 0) : null} />
        <Stat label={t('Unspent credit', 'رصيد غير مستخدم')} value={list ? money(list.totals.reduce((s, x) => s + Number(x.balance), 0)) : null} unit="SAR" />
        <Stat label={t('Companies with credit', 'شركات لديها رصيد')} value={list ? list.totals.length : null} />
      </div>

      {/* Side by side on wide screens: issue on one half, records on the other. */}
      <div className="wide-page grid items-start gap-4 xl:grid-cols-2">
        <form onSubmit={issue} className="card space-y-3 !p-4 [&_.input]:!py-2 [&_.label]:!mb-1">
          <h2 className="text-lg font-bold">{t('Issue a coupon', 'إصدار قسيمة')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Company', 'الشركة')}>
              <select className="input" required disabled={companies === null} value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>
                <option value="" disabled>{companies === null ? t('Loading…', 'جارٍ التحميل…') : companies.length ? t('Select a company…', 'اختر الشركة…') : t('No companies yet', 'لا توجد شركات')}</option>
                {companies?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t('Guest name', 'اسم الضيف')}><input className="input" required value={f.guestName} onChange={(e) => setF({ ...f, guestName: e.target.value })} /></Field>
            <Field label={t('ID', 'الهوية')}><input className="input" required onBlur={() => void fillCompany()} value={f.roomOrRef} onChange={(e) => setF({ ...f, roomOrRef: e.target.value })} /></Field>
            <Field label={t('Note (optional)', 'ملاحظة (اختياري)')}><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <Field label={t('WhatsApp number (optional)', 'رقم واتساب (اختياري)')}><input className="input" type="tel" inputMode="tel" dir="ltr" placeholder="05xxxxxxxx / +9665…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label={t('Email (optional)', 'البريد الإلكتروني (اختياري)')}><input className="input" type="email" dir="ltr" placeholder="guest@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          </div>
          <GuestPicker name={f.guestName} idNo={f.roomOrRef} onPick={(g) => setF((x) => ({ ...x, companyId: companyFor(g, x.companyId), guestName: g.name, roomOrRef: g.idNo, phone: g.phone ?? '', email: g.email ?? '' }))} />
          <div className="space-y-3">
            <div>
              <label className="label">{t('Credit (SAR)', 'الرصيد (ريال)')}</label>
              <div className="flex flex-wrap items-center gap-2">
                <input className="input !w-28 text-lg font-bold tabular-nums" required inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" value={f.amount} onChange={(e) => setF({ ...f, amount: noLeadingZero(e.target.value) })} />
                {AMOUNTS.map((a) => <button type="button" key={a} onClick={() => setF({ ...f, amount: String(a) })} className={`btn-sm ${f.amount === String(a) ? 'btn' : 'btn-ghost'}`}>{a}</button>)}
              </div>
            </div>
            <div>
              <label className="label">{t('Valid for (days)', 'الصلاحية (أيام)')}</label>
              <div className="flex flex-wrap items-center gap-2">
                <input className="input !w-24 text-lg font-bold tabular-nums" inputMode="numeric" disabled={!!f.custom} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} aria-label={t('Days', 'أيام')} />
                {DAYS.map((d) => <button type="button" key={d} onClick={() => setF({ ...f, days: String(d), custom: '' })} className={`btn-sm ${!f.custom && f.days === String(d) ? 'btn' : 'btn-ghost'}`}>{d}</button>)}
                <input type="datetime-local" className="input !w-auto !py-1.5 text-xs" aria-label={t('Or exact date', 'أو تاريخ محدد')} title={t('Or pick an exact expiry', 'أو اختر انتهاءً محدداً')} value={f.custom} onChange={(e) => setF({ ...f, custom: e.target.value })} />
              </div>
            </div>
          </div>
          {companies && !companies.length && <p className="text-sm text-warn">{t('An administrator must add companies first (Administration → Companies).', 'يجب أن يضيف المدير الشركات أولاً (الإدارة ← الشركات).')}</p>}
          <div className="flex [&>*]:w-full"><BusyButton busy={busy} disabled={!f.companyId}>{t('Issue coupon', 'إصدار القسيمة')}</BusyButton></div>
        </form>

        <section className="card min-w-0 !p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-ink/10 p-4">
            <h2 className="me-auto text-lg font-bold">{t('Coupon records', 'سجل القسائم')}</h2>
            <div className="relative w-full sm:w-72"><Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/40" /><input className="input !ps-9" placeholder={t('Card no., guest, ID, phone or company', 'رقم القسيمة أو الضيف أو الهوية أو الشركة')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
            <div className="flex flex-wrap gap-1.5">{([
              ['active', t('Active', 'النشطة')],
              ['paused', t('Paused', 'موقوفة')],
              ['expired', t('Expired', 'منتهية')],
              ['cancelled', t('Cancelled', 'ملغاة')],
              ['all', t('All', 'الكل')]
            ] as const).map(([v, label]) => <button key={v} className={`btn-sm ${view === v ? 'btn' : 'btn-ghost'}`} onClick={() => { if (v !== view) { setView(v); setPage(1); } }}>{label}</button>)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-ink/10 p-3">
            <select className="input !w-auto !py-1.5" aria-label={t('Company', 'الشركة')} value={flt.company} onChange={(e) => filter({ company: e.target.value })}>
              <option value="">{t('All companies', 'كل الشركات')}</option>
              {companies?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="input !w-auto !py-1.5" aria-label={t('Date type', 'نوع التاريخ')} value={flt.dateField} onChange={(e) => filter({ dateField: e.target.value })}>
              <option value="created">{t('Issued', 'تاريخ الإصدار')}</option>
              <option value="expires">{t('Expires', 'تاريخ الانتهاء')}</option>
            </select>
            <input type="date" className="input !w-auto !py-1.5" aria-label={t('From', 'من')} value={flt.from} max={flt.to || undefined} onChange={(e) => filter({ from: e.target.value })} />
            <span className="text-ink/40">→</span>
            <input type="date" className="input !w-auto !py-1.5" aria-label={t('To', 'إلى')} value={flt.to} min={flt.from || undefined} onChange={(e) => filter({ to: e.target.value })} />
            <select className="input !w-auto !py-1.5" aria-label={t('Sort', 'الترتيب')} value={flt.sort} onChange={(e) => filter({ sort: e.target.value })}>
              <option value="newest">{t('Newest first', 'الأحدث أولاً')}</option>
              <option value="oldest">{t('Oldest first', 'الأقدم أولاً')}</option>
              <option value="number">{t('Card number', 'رقم القسيمة')}</option>
              <option value="expiring">{t('Expiring soonest', 'الأقرب انتهاءً')}</option>
              <option value="balance">{t('Highest balance', 'الأعلى رصيداً')}</option>
            </select>
            <button className="btn-ghost btn-sm" onClick={() => filter(NO_FILTER)}>{t('Clear', 'مسح')}</button>
            <a className="btn-ghost btn-sm" href={`/api/passes/list?${listQs}&format=csv`}>CSV</a>
          </div>
          <DataTable rows={shown} cols={cols} rowKey={(w) => w.id} onRowClick={(w) => openRecord(w.id)} empty={t('No records found.', 'لا توجد سجلات.')} />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 p-3 text-xs text-ink/50">
            <span>{opening ? t('Opening…', 'جارٍ الفتح…') : t('Select a record to see its QR code, history and actions.', 'اختر سجلاً لعرض الرمز والسجل والإجراءات.')}</span>
            <div className="flex items-center gap-2 text-sm text-ink/70">
              <span>{list ? `${list.count} ${t('records', 'سجل')}` : '…'}</span>
              <button className="btn-ghost btn-sm" disabled={!list || page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous"><ChevronLeft size={14} className="rtl:rotate-180" /></button>
              <span className="tabular-nums">{list ? `${list.page} / ${list.pages}` : '– / –'}</span>
              <button className="btn-ghost btn-sm" disabled={!list || page >= list.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next"><ChevronRight size={14} className="rtl:rotate-180" /></button>
            </div>
          </div>
        </section>
      </div>

      {issued && (
        <Modal wide title={`${t('Coupon ready', 'القسيمة جاهزة')} · ${issued.guest}`} onClose={() => setIssued(null)}>
          <div className="grid items-center gap-3 text-center md:grid-cols-2">
            <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={issued.qr} alt="QR" className="mx-auto aspect-square w-[min(16rem,40vh)]" />
            <p className="text-sm text-ink/70">{t('The guest scans this with their phone camera to open their coupon.', 'يمسح الضيف الرمز بكاميرا هاتفه لفتح قسيمته.')}</p>
            </div>
            <SendPanel target={{ cardNo: issued.cardNo, room: issued.room, id: issued.id, token: issued.token, url: issued.url, guest: issued.guest, balance: issued.balance, expiresAt: issued.expiresAt, phone: issued.phone, email: issued.email }} org={me?.org ?? ''} emailEnabled={!!me?.emailEnabled} onSaved={load} />
          </div>
        </Modal>
      )}

      {sel && selInfo && (
        <Modal xl title={sel.wallet.guestName} onClose={() => setSel(null)}>
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm text-ink/70">{cardLabel(sel.wallet.cardNo)} · {sel.wallet.company} · {sel.wallet.roomOrRef}{(sel.wallet as { note?: string | null }).note ? ` · ${(sel.wallet as { note?: string | null }).note}` : ''}</div><Badge tone={selInfo[0]}>{selInfo[1]}</Badge></div>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="text-4xl font-bold tabular-nums">{sel.wallet.balance}<span className="ms-2 text-base font-medium text-ink/50">/ {sel.wallet.initial} SAR</span></div>
              <div className="text-sm text-ink/60">{t('Expires', 'ينتهي')}: {dt(sel.wallet.expiresAt)}</div>
              <div className="text-sm text-ink/60">{t('Saved on phones', 'محفوظة على هواتف')}: {(sel.wallet as { phones?: number }).phones ?? 0}</div>
            </div>
            <div className="space-y-2">
              <div className="text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={selQr} alt="QR" className="mx-auto aspect-square w-[min(13rem,30vh)] rounded-xl border border-ink/10" />
                <p className="mx-auto mt-1 max-w-[13rem] text-xs text-ink/50">{t('Guest scans to open their coupon, or cashier scans for payment.', 'يمسحه الضيف لفتح قسيمته أو الكاشير للدفع.')}</p>
              </div>
              <div className="space-y-3">
                {canAct && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {sel.wallet.status === 'ACTIVE' && <button disabled={busy} className="btn-ghost btn-sm" onClick={() => act(sel.wallet.id, 'TOPUP')}><Plus size={14} />{t('Top up', 'شحن')}</button>}
                    <button disabled={busy} className="btn-ghost btn-sm" onClick={() => act(sel.wallet.id, 'EXTEND')}><CalendarPlus size={14} />{t('Extend', 'تمديد')}</button>
                    {sel.wallet.status === 'ACTIVE' && <button disabled={busy} className="btn-ghost btn-sm" onClick={() => act(sel.wallet.id, 'STOP')}><PauseCircle size={14} />{t('Stop coupon', 'إيقاف')}</button>}
                    {sel.wallet.status === 'SUSPENDED' && <button disabled={busy} className="btn btn-sm" onClick={() => act(sel.wallet.id, 'RESUME')}><PlayCircle size={14} />{t('Resume coupon', 'استئناف')}</button>}
                    <button disabled={busy} className="btn-ghost btn-sm" onClick={() => act(sel.wallet.id, 'REPLACE_QR')}><RefreshCw size={14} />{t('Replace QR', 'استبدال الرمز')}</button>
                    {me?.role === 'ADMIN' && sel.wallet.status !== 'EXPIRED' && <button disabled={busy} className="btn-danger btn-sm" onClick={() => act(sel.wallet.id, 'CANCEL')}><XCircle size={14} />{t('Cancel coupon', 'إلغاء القسيمة')}</button>}
                  </div>
                )}
              </div>
            </div>
            </div>

            <SendPanel target={{ cardNo: sel.wallet.cardNo, room: sel.wallet.roomOrRef, id: sel.wallet.id, token: sel.wallet.token, url: sel.url, guest: sel.wallet.guestName, balance: sel.wallet.balance, expiresAt: sel.wallet.expiresAt, phone: sel.wallet.phone, email: sel.wallet.email }} org={me?.org ?? ''} emailEnabled={!!me?.emailEnabled} onSaved={() => { load(); openRecord(sel.wallet.id); }} />

            <div>
              <h3 className="mb-2 text-sm font-bold">{t('History', 'السجل')}</h3>
              <ul className="divide-y divide-ink/10 rounded-xl border border-ink/10 lg:max-h-[min(24rem,calc(100vh-13rem))] lg:overflow-y-auto">
                {sel.transactions.map((x) => (
                  <li key={x.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-semibold">{typeLabel(x.type)}{x.restaurant ? ` · ${x.restaurant}` : ''} {x.cancelled && <Badge tone="warn">{t('Cancelled', 'ملغاة')}</Badge>} {x.status === 'DECLINED' && <Badge tone="bad">{t('Declined', 'مرفوضة')}</Badge>}</div>
                      <div className="text-xs text-ink/50">{dt(x.at)}{x.actor ? ` · ${x.actor}` : ''}{x.reason ? ` · ${x.reason}` : ''}</div>
                      {x.cancelled && <div className="mt-1 text-xs text-warn">{t('Cancelled by', 'أُلغيت بواسطة')} {x.cancelled.by ?? '—'} · {dt(x.cancelled.at)} · {x.cancelled.creditReturned ? t('credit returned to the guest', 'أُعيد الرصيد للضيف') : t('credit not returned (coupon was no longer active)', 'لم يُعد الرصيد (القسيمة غير نشطة)')}</div>}
                    </div>
                    <span className={`shrink-0 font-bold tabular-nums ${x.status === 'DECLINED' || x.cancelled ? 'text-ink/40 line-through' : x.type === 'ISSUANCE' ? 'text-ok' : ''}`}>{x.type === 'ISSUANCE' ? '+' : x.type === 'REDEMPTION' && x.status === 'APPROVED' ? '−' : ''}{x.amount}</span>
                  </li>
                ))}
                {!sel.transactions.length && <li className="p-4 text-center text-sm text-ink/50">{t('No activity yet.', 'لا يوجد نشاط.')}</li>}
              </ul>
              <p className="mt-2 text-xs text-ink/50">{t('Charges made at a partner can only be cancelled by that partner’s cashier.', 'العمليات لدى الشريك لا يلغيها إلا كاشير الشريك.')}</p>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
