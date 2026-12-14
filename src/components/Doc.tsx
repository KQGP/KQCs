'use client';
import type { ReactNode } from 'react';
import { useLang } from './Lang';

export type Issuer = { name: string; address: string; vat: string };

/** Letterhead for printable documents (statements, invoices, vouchers). */
export function Letterhead({ issuer, title, number, stamp, tone = 'ok' }: { issuer: Issuer; title: string; number?: string; stamp?: string; tone?: 'ok' | 'bad' }) {
  const { t } = useLang();
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-4">
      <div className="flex items-center gap-3">
        <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand text-xl font-bold text-white print:border print:border-ink print:bg-white print:text-ink">{issuer.name.slice(0, 1)}</div>
        <div><div className="text-lg font-bold leading-tight">{issuer.name}</div>
          {issuer.address && <div className="whitespace-pre-line text-xs text-ink/60">{issuer.address}</div>}
          {issuer.vat && <div className="text-xs text-ink/60">{t('VAT No.', 'الرقم الضريبي')}: <span dir="ltr">{issuer.vat}</span></div>}</div>
      </div>
      <div className="text-end">
        <div className="text-2xl font-bold uppercase tracking-wide">{title}</div>
        {number && <div className="font-mono text-sm" dir="ltr">{number}</div>}
        {stamp && <div className={`mt-1 inline-block rounded border-2 px-2 py-0.5 text-sm font-bold uppercase tracking-widest ${tone === 'ok' ? 'border-ok text-ok' : 'border-bad text-bad'}`}>{stamp}</div>}
      </div>
    </header>
  );
}

export const Meta = ({ label, children }: { label: string; children: ReactNode }) => (
  <div><div className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">{label}</div><div className="text-sm font-medium">{children}</div></div>
);
