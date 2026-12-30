import { useEffect, useRef } from 'react';
import { LIVE_CHANNEL, invalidateCache } from './client';

type Scope = 'staff' | 'cashier';
const FAST_MS = 5000;
const IDLE_MS = 30_000;             // nothing happened and nobody touched the page for a while
const IDLE_AFTER = 2 * 60_000;

/** One poller per scope, shared by every component on the page. */
function createPoller(scope: Scope) {
  const subs = new Set<() => void>();
  let last: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let activeAt = Date.now();
  let channel: BroadcastChannel | null = null;

  const notify = () => { invalidateCache(); subs.forEach((f) => f()); };
  const schedule = () => {
    clearTimeout(timer);
    if (subs.size) timer = setTimeout(tick, Date.now() - activeAt > IDLE_AFTER ? IDLE_MS : FAST_MS);
  };
  async function tick() {
    if (running) return;
    running = true;
    try {
      if (document.visibilityState === 'visible') {
        const r = await fetch(`/api/live?as=${scope}`, { cache: 'no-store' });
        if (r.ok) {
          const { v } = (await r.json()) as { v: string };
          if (last !== null && v !== last) { activeAt = Date.now(); notify(); }
          last = v;
        }
      }
    } catch { /* offline: try again on the next tick */ }
    running = false;
    schedule();
  }
  const touch = () => { activeAt = Date.now(); };
  const wake = () => { if (document.visibilityState === 'visible') { touch(); void tick(); } };

  return (f: () => void) => {
    subs.add(f);
    if (subs.size === 1) {
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('pointerdown', touch);
      window.addEventListener('keydown', touch);
      // A change made in another tab of this browser arrives at once, without waiting for the next tick.
      if ('BroadcastChannel' in window) { channel = new BroadcastChannel(LIVE_CHANNEL); channel.onmessage = notify; }
      touch();
      void tick();
    }
    return () => {
      subs.delete(f);
      if (subs.size) return;
      clearTimeout(timer);
      channel?.close(); channel = null;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  };
}

const pollers = { staff: createPoller('staff'), cashier: createPoller('cashier') };

/** Calls `onChange` shortly after money or records change anywhere (another device, the cashier, a customer's phone). */
export function useLive(onChange: () => void, { scope = 'staff', enabled = true }: { scope?: Scope; enabled?: boolean } = {}) {
  const ref = useRef(onChange);
  ref.current = onChange;
  useEffect(() => (enabled ? pollers[scope](() => ref.current()) : undefined), [scope, enabled]);
}
