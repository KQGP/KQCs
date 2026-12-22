'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Banknote, BedDouble, BookOpen, Building2, FileText, KeyRound, LayoutDashboard, LogOut, Menu, Receipt, ScrollText, Store, Users, X, type LucideIcon } from 'lucide-react';
import { useLang } from './Lang';
import DeviceChip from './DeviceChip';
import { APP_NAME } from '@/lib/brand';
import { api, clearApiCache } from '@/lib/client';

type Role = 'ADMIN' | 'ACCOUNTANT' | 'STAFF';
export type Me = { name: string; role: Role; owner: boolean; org: string; emailEnabled: boolean; walletEnabled: boolean };
type Item = { href: string; label: string; Icon: LucideIcon };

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
    { label: t('Front desk', 'المكتب الأمامي'), roles: ['ADMIN', 'STAFF'], items: [{ href: '/hotel', label: t('Reception', 'الاستقبال'), Icon: BedDouble }] },
    { label: t('Accounting', 'المحاسبة'), roles: ['ADMIN', 'ACCOUNTANT'], items: [
      { href: '/erp', label: t('Overview', 'نظرة عامة'), Icon: LayoutDashboard }, { href: '/erp/ledger', label: t('Ledger', 'دفتر العمليات'), Icon: BookOpen },
      { href: '/erp/statements', label: t('Statements', 'كشوف الحساب'), Icon: FileText }, { href: '/erp/invoices', label: t('Invoices', 'الفواتير'), Icon: Receipt },
      { href: '/erp/payouts', label: t('Merchant payouts', 'مستحقات التجار'), Icon: Banknote }
    ] },
    { label: t('Administration', 'الإدارة'), roles: ['ADMIN'], items: [
      { href: '/admin/restaurants', label: t('Merchants', 'التجار'), Icon: Store }, { href: '/admin/companies', label: t('Companies', 'الشركات'), Icon: Building2 },
      { href: '/admin/staff', label: t('Staff accounts', 'حسابات الموظفين'), Icon: Users }, { href: '/admin/audit', label: t('Audit log', 'سجل العمليات'), Icon: ScrollText }
    ] }
  ];
  const roleLabel = { ADMIN: t('Administrator', 'مدير'), ACCOUNTANT: t('Accountant', 'محاسب'), STAFF: t('Reception', 'استقبال') };
  const signOut = async () => { clearApiCache(); await fetch('/api/auth/logout', { method: 'POST' }); window.location.href = '/login'; };

  const sidebar = (
    <div className="flex h-full flex-col bg-ink text-white">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-accent/60 bg-brand text-lg font-bold">{(me?.org ?? 'H').slice(0, 1)}</div>
        <div className="min-w-0"><div className="truncate font-bold leading-tight">{me?.org ?? '…'}</div><div className="text-xs text-white/60">{APP_NAME}</div></div>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {groups.filter((g) => me && g.roles.includes(me.role)).map((g) => (
          <div key={g.label}>
            <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/40">{g.label}</div>
            {g.items.map(({ href, label, Icon }) => {
              const on = href === '/erp' ? path === '/erp' : path === href || path.startsWith(href + '/');
              return <Link key={href} href={href} prefetch aria-current={on ? 'page' : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${on ? 'bg-white/12 text-white' : 'text-white/70 hover:bg-white/8 hover:text-white'}`}><Icon size={18} className={on ? 'text-accent' : ''} />{label}</Link>;
            })}
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-white/10 p-3">
        {me && me.role !== 'ACCOUNTANT' && <DeviceChip />}
        {me && <div className="px-3 pb-2"><div className="truncate text-sm font-semibold">{me.name}</div><div className="text-xs text-white/60">{roleLabel[me.role]}</div></div>}
        <Link href="/account" prefetch className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/8 hover:text-white"><KeyRound size={16} />{t('My account', 'حسابي')}</Link>
        <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/8 hover:text-white"><span className="grid h-4 w-4 place-items-center text-[11px] font-bold">{lang === 'ar' ? 'EN' : 'ع'}</span>{lang === 'ar' ? 'English' : 'العربية'}</button>
        <button onClick={signOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/8 hover:text-white"><LogOut size={16} />{t('Sign out', 'تسجيل الخروج')}</button>
      </div>
    </div>
  );

  return (
    <MeCtx.Provider value={me}>
      <div className="min-h-screen lg:flex">
        <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 lg:block">{sidebar}</aside>
        <header className="no-print sticky top-0 z-30 flex items-center justify-between bg-ink px-4 py-3 text-white lg:hidden">
          <div className="flex items-center gap-2 font-bold"><span className="grid h-8 w-8 place-items-center rounded-lg border border-accent/60 bg-brand text-sm">{(me?.org ?? 'H').slice(0, 1)}</span>{me?.org ?? ''}</div>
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
