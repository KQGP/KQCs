'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

type L = 'en' | 'ar';
const Ctx = createContext<{ lang: L; setLang: (l: L) => void; t: (en: string, ar: string) => string }>({ lang: 'en', setLang: () => {}, t: (en) => en });
export const useLang = () => useContext(Ctx);

export function Providers({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<L>('en');
  useEffect(() => { const s = localStorage.getItem('lang'); if (s === 'ar' || s === 'en') setLang(s); }, []);
  useEffect(() => {
    document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('lang', lang);
  }, [lang]);
  useEffect(() => { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); }, []);
  const t = useCallback((en: string, ar: string) => (lang === 'ar' ? ar : en), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function LangToggle() {
  const { lang, setLang } = useLang();
  return <button className="btn-ghost no-print !px-3 !py-1.5 text-sm" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button>;
}
