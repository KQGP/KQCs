'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Banknote, BedDouble, BookOpen, Building2, FileText, KeyRound, LayoutDashboard, List, LogOut, Menu, Receipt, ScrollText, Store, Users, X, type LucideIcon } from 'lucide-react';
import { useLang } from './Lang';
import DeviceChip from './DeviceChip';
import { api, clearApiCache } from '@/lib/client';

type Role = 'ADMIN' | 'ACCOUNTANT' | 'STAFF';
export type Me = { name: string; role: Role; owner: boolean; org: string; emailEnabled: boolean; walletEnabled: boolean };
type Item = { href: string; label: string; Icon: LucideIcon };

/** Each section has its own colour (RGB); it drives `brand` for everything on that page. */
const HUES: Record<string, string> = {
  '/guests': '14 116 144',
  '/reception': '91 61 245', '/erp': '29 90 216', '/erp/books': '161 98 7', '/erp/ledger': '15 118 110', '/erp/statements': '126 46 190', '/erp/invoices': '190 24 93', '/erp/payouts': '21 128 61',
  '/admin/partners': '194 65 12', '/admin/companies': '3 105 161', '/admin/staff': '162 28 175', '/admin/audit': '71 85 105'
};

const MeCtx = createContext<Me | null>(null);
/** Shared session info loaded once by AppShell so pages never duplicate /api/auth/me calls. */
export const useMe = () => useContext(MeCtx);

export default function AppShell({ children }: { children: ReactNode }) {
  const { t, lang, setLang } = useLang();
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { api<Me>('/api/auth/me').then((r) => { if (r.ok) setMe(r.data); }); }, []);
  useEffect(() => setOpen(false), [path]);

  const groups: { label: string; roles: Role[]; items: Item[] }[] = [
    { label: t('Front desk', 'المكتب الأمامي'), roles: ['ADMIN', 'STAFF'], items: [{ href: '/reception', label: t('Reception', 'الاستقبال'), Icon: BedDouble }] },
    { label: t('Records', 'السجلات'), roles: ['ADMIN', 'STAFF', 'ACCOUNTANT'], items: [{ href: '/guests', label: t('Guests', 'سجل الضيوف'), Icon: Users }] },
    { label: t('Accounting', 'المحاسبة'), roles: ['ADMIN', 'ACCOUNTANT'], items: [
      { href: '/erp', label: t('Overview', 'نظرة عامة'), Icon: LayoutDashboard }, { href: '/erp/books', label: t('Books', 'الدفاتر'), Icon: BookOpen }, { href: '/erp/ledger', label: t('Transactions', 'العمليات'), Icon: List },
      { href: '/erp/statements', label: t('Statements', 'كشوف الحساب'), Icon: FileText }, { href: '/erp/invoices', label: t('Invoices', 'الفواتير'), Icon: Receipt },
      { href: '/erp/payouts', label: t('Partner payouts', 'مستحقات الشركاء'), Icon: Banknote }
    ] },
    { label: t('Administration', 'الإدارة'), roles: ['ADMIN'], items: [
      { href: '/admin/partners', label: t('Partners', 'الشركاء'), Icon: Store }, { href: '/admin/companies', label: t('Companies', 'الشركات'), Icon: Building2 },
      { href: '/admin/staff', label: t('Staff accounts', 'حسابات الموظفين'), Icon: Users }, { href: '/admin/audit', label: t('Audit log', 'سجل العمليات'), Icon: ScrollText }
    ] }
  ];
  const roleLabel = { ADMIN: t('Administrator', 'مدير'), ACCOUNTANT: t('Accountant', 'محاسب'), STAFF: t('Reception', 'استقبال') };
  const signOut = async () => { clearApiCache(); await fetch('/api/auth/logout', { method: 'POST' }); window.location.href = '/login'; };

  const hue = Object.keys(HUES).filter((h) => path === h || path.startsWith(h + '/')).sort((a, b) => b.length - a.length)[0];

  const sidebar = (
    <div className="flex h-full flex-col overflow-hidden bg-ink text-white lg:rounded-[2rem]">
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl rounded-br-md bg-accent text-ink text-lg font-bold">{(me?.org ?? 'H').slice(0, 1)}</div>
        <div className="min-w-0"><div className="truncate font-bold leading-tight">{me?.org ?? '…'}</div></div>
      </div>
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 [@media(min-height:860px)]:space-y-4">
        {groups.filter((g) => me && g.roles.includes(me.role)).map((g) => (
          <div key={g.label}>
            <div className="px-3 text-[11px] font-medium text-white/50 [@media(min-height:860px)]:pb-1">{g.label}</div>
            {g.items.map(({ href, label, Icon }) => {
              const on = href === '/erp' ? path === '/erp' : path === href || path.startsWith(href + '/');
              return <Link key={href} href={href} prefetch aria-current={on ? 'page' : undefined} className={`flex items-center gap-3 rounded-full p-0.5 pe-3 [@media(min-height:860px)]:p-1.5 text-sm font-medium transition ${on ? 'bg-white text-ink' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full [@media(min-height:860px)]:h-8 [@media(min-height:860px)]:w-8 text-white" style={{ background: `rgb(${HUES[href]})` }}><Icon size={16} /></span>{label}</Link>;
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-2">
        {me && me.role !== 'ACCOUNTANT' && <DeviceChip />}
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1 px-2">{me && <><div className="truncate text-sm font-semibold">{me.name}</div><div className="text-xs text-white/60">{roleLabel[me.role]}</div></>}</div>
          <Link href="/account" prefetch title={t('My account', 'حسابي')} aria-label={t('My account', 'حسابي')} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"><KeyRound size={16} /></Link>
          <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} title={lang === 'ar' ? 'English' : 'العربية'} aria-label={lang === 'ar' ? 'English' : 'العربية'} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white text-xs font-bold">{lang === 'ar' ? 'EN' : 'ع'}</button>
          <button onClick={signOut} title={t('Sign out', 'تسجيل الخروج')} aria-label={t('Sign out', 'تسجيل الخروج')} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"><LogOut size={16} /></button>
        </div>
      </div>
    </div>
  );

  return (
    <MeCtx.Provider value={me}>
      <div className="min-h-screen lg:flex" style={hue ? ({ '--brand': HUES[hue] } as React.CSSProperties) : undefined}>
        <aside className="no-print sticky top-0 hidden h-screen w-72 shrink-0 p-3 lg:block">{sidebar}</aside>
        <header className="no-print sticky top-0 z-30 flex items-center justify-between bg-ink px-4 py-3 text-white lg:hidden">
          <div className="flex items-center gap-2 font-bold"><span className="grid h-8 w-8 place-items-center rounded-xl rounded-br-sm bg-accent text-ink text-sm">{(me?.org ?? 'H').slice(0, 1)}</span>{me?.org ?? ''}</div>
          <button aria-label="Menu" onClick={() => setOpen(true)} className="rounded-lg p-2 hover:bg-white/10"><Menu size={22} /></button>
        </header>
        {open && (
          <div className="no-print fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-ink/60" onClick={() => setOpen(false)} />
            <div className="absolute inset-y-0 start-0 w-72 max-w-[85%] shadow-xl">{sidebar}
              <button aria-label="Close menu" onClick={() => setOpen(false)} className="absolute end-2 top-3 rounded-lg p-2 text-white hover:bg-white/10"><X size={20} /></button></div>
          </div>
        )}
        <main className="min-w-0 flex-1 p-4 sm:p-8">
          <div className="mx-auto max-w-6xl space-y-6">
            {children}
          </div>
        </main>
      </div>
    </MeCtx.Provider>
  );
}
