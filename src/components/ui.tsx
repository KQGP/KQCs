'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { useLang } from './Lang';
import { noLeadingZero } from '@/lib/client';

export function Modal({ title, onClose, children, wide, xl }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; xl?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto bg-ink/50 sm:items-start sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`w-full ${xl ? 'sm:max-w-5xl sm:!my-2' : wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[92vh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:my-10 sm:rounded-2xl`}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="btn-ghost btn-sm !p-1.5"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

const TONES = { ok: 'bg-ok/10 text-ok', bad: 'bg-bad/10 text-bad', warn: 'bg-warn/10 text-warn', muted: 'bg-ink/10 text-ink/70', brand: 'bg-brand/10 text-brand' };
export const Badge = ({ tone = 'muted', children }: { tone?: keyof typeof TONES; children: ReactNode }) => <span className={`badge ${TONES[tone]}`}>{children}</span>;

export const Skeleton = ({ className = '' }: { className?: string }) => <div aria-hidden="true" className={`animate-pulse rounded-lg bg-ink/10 ${className}`} />;
export const Spinner = ({ size = 16 }: { size?: number }) => <Loader2 size={size} className="animate-spin" aria-label="Loading" />;

/** Rolls a number from its old value to the new one. Anything that is not a plain number is shown as it is. */
export function CountUp({ value }: { value: ReactNode }) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : null;
  const [shown, setShown] = useState(text);
  const last = useRef(0);
  useEffect(() => {
    setShown(text);
    if (text === null || !/^-?[\d,]+(\.\d+)?$/.test(text)) return;
    const to = Number(text.replace(/,/g, '')), from = last.current, places = text.split('.')[1]?.length ?? 0;
    last.current = to;
    if (from === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let id = 0, start = 0;
    const step = (now: number) => {
      start ||= now;
      const p = Math.min(1, (now - start) / 800);
      // The last frame is the exact text from the server.
      setShown(p === 1 ? text : (from + (to - from) * (1 - (1 - p) ** 3)).toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: text.includes(',') }));
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [text]);
  return <>{text === null ? value : shown}</>;
}

/** `value={null}` shows a skeleton while data is loading. */
export const Stat = ({ label, value, unit, hint, tone }: { label: string; value: ReactNode | null; unit?: string; hint?: ReactNode; tone?: 'ok' | 'bad' | 'warn' }) => (
  <div className="card stat relative overflow-hidden !p-5">
    <span aria-hidden="true" className="absolute -end-6 -top-6 h-16 w-16 rounded-full bg-brand/10" />
    <div className="text-sm font-medium text-ink/60">{label}</div>
    {value === null ? <Skeleton className="mt-2 h-8 w-28" /> : <div className={`mt-1 text-2xl font-bold tabular-nums ${tone === 'ok' ? 'text-ok' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : ''}`}><CountUp value={value} />{unit && <span className="ms-1 text-sm font-medium text-ink/60">{unit}</span>}</div>}
    {hint && <div className="mt-0.5 text-xs text-ink/50">{hint}</div>}
  </div>
);

export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) => (
  <div className="flex flex-wrap items-end justify-between gap-3">
    <div><span aria-hidden="true" className="no-print mb-3 block h-2 w-10 rounded-full bg-brand" /><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>{subtitle && <p className="mt-1 max-w-2xl text-sm text-ink/60">{subtitle}</p>}</div>
    <div className="no-print flex flex-wrap gap-2">{actions}</div>
  </div>
);

/** Primary button that shows a spinner and disables itself while `busy`. */
export const BusyButton = ({ busy, children, className = 'btn', ...rest }: { busy?: boolean; children: ReactNode; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button {...rest} className={className} disabled={busy || rest.disabled}>{busy && <Spinner />}{children}</button>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => <div><label className="label">{label}</label>{children}</div>;

type ConfirmOpts = { title: string; message?: string; confirmText?: string; danger?: boolean };
type PromptOpts = { title: string; label: string; defaultValue?: string; type?: string; inputMode?: 'text' | 'numeric' | 'decimal' | 'email'; note?: string; confirmText?: string; optional?: boolean; minLength?: number };
type Ctx = { confirm: (o: ConfirmOpts) => Promise<boolean>; prompt: (o: PromptOpts) => Promise<string | null>; toast: (m: string, tone?: 'ok' | 'bad') => void };
const UICtx = createContext<Ctx>(null as unknown as Ctx);
export const useUI = () => useContext(UICtx);

function PromptForm({ o, onDone }: { o: PromptOpts; onDone: (v: string | null) => void }) {
  const { t } = useLang();
  const [v, setV] = useState(o.defaultValue ?? '');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onDone(v); }} className="space-y-3">
      <Field label={o.label}><input className="input" autoFocus type={o.type ?? 'text'} inputMode={o.inputMode} required={!o.optional} minLength={o.minLength} value={v} onChange={(e) => setV(o.inputMode === 'decimal' ? noLeadingZero(e.target.value) : e.target.value)} /></Field>
      {o.note && <p className="text-xs text-ink/60">{o.note}</p>}
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => onDone(null)}>{t('Cancel', 'إلغاء')}</button><button className="btn">{o.confirmText ?? t('Save', 'حفظ')}</button></div>
    </form>
  );
}

export function UIProvider({ children }: { children: ReactNode }) {
  const { t } = useLang();
  type Dlg = { kind: 'confirm'; o: ConfirmOpts; done: (v: boolean) => void } | { kind: 'prompt'; o: PromptOpts; done: (v: string | null) => void };
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [toasts, setToasts] = useState<{ id: number; m: string; tone: 'ok' | 'bad' }[]>([]);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((done) => setDlg({ kind: 'confirm', o, done })), []);
  const prompt = useCallback((o: PromptOpts) => new Promise<string | null>((done) => setDlg({ kind: 'prompt', o, done })), []);
  const toast = useCallback((m: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, m, tone }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 4500);
  }, []);
  const finish = (v: boolean | string | null) => { const d = dlg; setDlg(null); if (d) (d.done as (x: boolean | string | null) => void)(d.kind === 'confirm' ? v === true : (v as string | null)); };

  return (
    <UICtx.Provider value={{ confirm, prompt, toast }}>
      {children}
      {dlg?.kind === 'confirm' && (
        <Modal title={dlg.o.title} onClose={() => finish(false)}>
          {dlg.o.message && <p className="mb-4 text-sm text-ink/80">{dlg.o.message}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => finish(false)}>{t('Cancel', 'إلغاء')}</button>
            <button autoFocus className={dlg.o.danger ? 'btn !bg-bad hover:!bg-bad/90' : 'btn'} onClick={() => finish(true)}>{dlg.o.confirmText ?? t('Confirm', 'تأكيد')}</button>
          </div>
        </Modal>
      )}
      {dlg?.kind === 'prompt' && <Modal title={dlg.o.title} onClose={() => finish(null)}><PromptForm o={dlg.o} onDone={finish} /></Modal>}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex flex-col items-center gap-2 px-4">
        {toasts.map((x) => <div key={x.id} className={`pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg ${x.tone === 'ok' ? 'bg-ink' : 'bg-bad'}`}>{x.m}</div>)}
      </div>
    </UICtx.Provider>
  );
}
