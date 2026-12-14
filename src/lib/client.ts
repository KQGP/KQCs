/** Fetch helper for pages: sends JSON, returns {ok,data}, and bounces to /login when the session ended. */
export async function api<T = any>(url: string, init?: { method?: string; body?: unknown }): Promise<{ ok: boolean; status: number; data: T }> {
  const r = await fetch(url, {
    method: init?.method ?? (init?.body !== undefined ? 'POST' : 'GET'),
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store'
  });
  if (r.status === 401 && !url.startsWith('/api/auth/') && !url.startsWith('/api/cashier/') && url !== '/api/redeem') {
    window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname);
  }
  const data = (await r.json().catch(() => ({}))) as T;
  return { ok: r.ok, status: r.status, data };
}

import { useEffect } from 'react';

export const riyadhToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400_000).toISOString().slice(0, 10);
export const money = (v: number | string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const invNo = (n: number) => `INV-${String(n).padStart(5, '0')}`;
export const payNo = (n: number) => `PAY-${String(n).padStart(5, '0')}`;

/** Re-load data when the user comes back to the tab, so screens never show stale numbers. */
export function useRefetchOnFocus(load: () => void) {
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', h); window.addEventListener('focus', h);
    return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('focus', h); };
  }, [load]);
}
