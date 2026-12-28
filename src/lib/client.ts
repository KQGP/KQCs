import { useEffect, useRef } from 'react';

type ApiResult<T> = { ok: boolean; status: number; data: T };

// In-memory SWR cache + in-flight GET deduplication so switching pages feels instant (0ms).
const CACHE_MAX_AGE_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 120;
const getCache = new Map<string, { data: any; at: number }>();
const inflightGets = new Map<string, Promise<ApiResult<any>>>();

// Bumped on every invalidation, so a request that started before a change never refills the cache with old data.
let generation = 0;
export const LIVE_CHANNEL = 'kqcs.live';
function announceChange() {
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel(LIVE_CHANNEL); ch.postMessage(1); ch.close();
}

export function getCached<T = any>(url: string): T | null {
  const e = getCache.get(url);
  if (!e) return null;
  if (Date.now() - e.at > CACHE_MAX_AGE_MS) { getCache.delete(url); return null; }
  return e.data as T;
}

export function setCached(url: string, data: any) {
  if (getCache.size >= MAX_CACHE_ENTRIES) getCache.clear();
  getCache.set(url, { data, at: Date.now() });
}

export function invalidateCache(...prefixes: string[]) {
  generation++;
  inflightGets.clear(); // a reload after a change must not join a request sent before it
  if (!prefixes.length) { getCache.clear(); return; }
  getCache.forEach((_, k) => {
    if (prefixes.some((p) => k.startsWith(p))) getCache.delete(k);
  });
}

export function clearApiCache() {
  generation++;
  getCache.clear();
  inflightGets.clear();
}

function autoInvalidate(url: string) {
  if (url.startsWith('/api/auth/logout')) return clearApiCache();
  if (url.startsWith('/api/passes/')) return invalidateCache('/api/passes/', '/api/accounting/overview', '/api/accounting/ledger', '/api/accounting/statement', '/api/companies', '/api/admin/audit');
  if (url.startsWith('/api/companies')) return invalidateCache('/api/companies', '/api/passes/', '/api/accounting/', '/api/admin/audit');
  if (url.startsWith('/api/accounting/invoices')) return invalidateCache('/api/accounting/', '/api/companies', '/api/admin/audit');
  if (url.startsWith('/api/accounting/settle')) return invalidateCache('/api/accounting/', '/api/admin/restaurants', '/api/cashier/payments', '/api/admin/audit');
  if (url.startsWith('/api/admin/restaurants')) return invalidateCache('/api/admin/restaurants', '/api/accounting/', '/api/admin/audit');
  if (url.startsWith('/api/admin/staff')) return invalidateCache('/api/admin/staff', '/api/admin/audit');
  if (url.startsWith('/api/admin/archive')) return invalidateCache('/api/companies', '/api/admin/restaurants', '/api/accounting/', '/api/admin/audit');
  if (url === '/api/redeem' || url.startsWith('/api/cashier/undo')) return invalidateCache('/api/cashier/', '/api/accounting/', '/api/passes/');
  invalidateCache(url.split('?')[0]);
}

/** Fetch helper for pages: sends JSON, caches GETs for instant navigation, dedupes concurrent GETs, and bounces to /login on 401. */
export async function api<T = any>(url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal; noCache?: boolean }): Promise<ApiResult<T>> {
  const method = (init?.method ?? (init?.body !== undefined ? 'POST' : 'GET')).toUpperCase();
  const isGet = method === 'GET' && init?.body === undefined;
  const canDedupe = isGet && !init?.signal;
  if (canDedupe) {
    const existing = inflightGets.get(url);
    if (existing) return existing as Promise<ApiResult<T>>;
  }

  const startedAt = generation;
  const run = (async (): Promise<ApiResult<T>> => {
    const r = await fetch(url, {
      method,
      headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: init?.signal
    });
    if (r.status === 401 && !url.startsWith('/api/auth/') && !url.startsWith('/api/cashier/') && !url.startsWith('/api/terminal/') && url !== '/api/redeem') {
      clearApiCache();
      window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname);
    }
    const data = (await r.json().catch(() => ({}))) as T;
    if (r.ok) {
      if (isGet && !init?.noCache && startedAt === generation) {
        if (getCache.size >= MAX_CACHE_ENTRIES) getCache.clear();
        getCache.set(url, { data, at: Date.now() });
      } else if (!isGet) {
        autoInvalidate(url);
        announceChange();
      }
    }
    return { ok: r.ok, status: r.status, data };
  })();

  if (canDedupe) {
    inflightGets.set(url, run);
    run.finally(() => { if (inflightGets.get(url) === run) inflightGets.delete(url); }).catch(() => {});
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

/** Drops leading zeros from a typed amount: 09 -> 9, 008 -> 8, while 0.5 stays. */
export const noLeadingZero = (v: string) => v.replace(/^0+(?=\d)/, '');
