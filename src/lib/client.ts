import { useEffect, useRef } from 'react';

type ApiResult<T> = { ok: boolean; status: number; data: T };

// Deduplicate identical concurrent GET requests (e.g. AppShell + page both asking /api/auth/me).
const inflightGets = new Map<string, Promise<ApiResult<any>>>();

/** Fetch helper for pages: sends JSON, returns {ok,data}, and bounces to /login when the session ended. */
export async function api<T = any>(url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<ApiResult<T>> {
  const method = init?.method ?? (init?.body !== undefined ? 'POST' : 'GET');
  const canDedupe = method === 'GET' && init?.body === undefined && !init?.signal;
  if (canDedupe) {
    const existing = inflightGets.get(url);
    if (existing) return existing as Promise<ApiResult<T>>;
  }

  const run = (async (): Promise<ApiResult<T>> => {
    const r = await fetch(url, {
      method,
      headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: init?.signal
    });
    if (r.status === 401 && !url.startsWith('/api/auth/') && !url.startsWith('/api/cashier/') && url !== '/api/redeem') {
      window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname);
    }
    const data = (await r.json().catch(() => ({}))) as T;
    return { ok: r.ok, status: r.status, data };
  })();

  if (canDedupe) {
    inflightGets.set(url, run);
    run.finally(() => { inflightGets.delete(url); }).catch(() => {});
  }
  return run;
}

export const riyadhToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400_000).toISOString().slice(0, 10);
export const money = (v: number | string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const invNo = (n: number) => `INV-${String(n).padStart(5, '0')}`;
export const payNo = (n: number) => `PAY-${String(n).padStart(5, '0')}`;

/** Re-load data when the user comes back to the tab, throttled so visibilitychange + focus don't fire twice. */
export function useRefetchOnFocus(load: () => void, minGapMs = 1500) {
  const lastRef = useRef(0);
  useEffect(() => {
    const h = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRef.current < minGapMs) return;
      lastRef.current = now;
      load();
    };
    document.addEventListener('visibilitychange', h); window.addEventListener('focus', h);
    return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('focus', h); };
  }, [load, minGapMs]);
}
