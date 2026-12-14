'use client';
import type { ReactNode } from 'react';
import { Skeleton } from './ui';

export type Col<T> = { header: string; cell: (r: T) => ReactNode; primary?: boolean; actions?: boolean; end?: boolean; hideOnMobile?: boolean };

/** Table on wide screens, stacked cards on phones. `rows={null}` means "still loading" and shows skeletons. */
export function DataTable<T>({ rows, cols, rowKey, onRowClick, empty, rowClass }: { rows: T[] | null; cols: Col<T>[]; rowKey: (r: T) => string; onRowClick?: (r: T) => void; empty: ReactNode; rowClass?: (r: T) => string }) {
  const primary = cols.find((c) => c.primary) ?? cols[0];
  const actions = cols.find((c) => c.actions);
  const rest = cols.filter((c) => c !== primary && c !== actions && !c.hideOnMobile);
  const click = (r: T) => onRowClick && { tabIndex: 0, onClick: () => onRowClick(r), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') onRowClick(r); } };
  const emptyBox = <div className="py-10 text-center text-sm text-ink/50">{empty}</div>;

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="tbl">
          <thead><tr>{cols.map((c, i) => <th key={i} className={c.end || c.actions ? '!text-end' : ''}>{c.header}</th>)}</tr></thead>
          <tbody>
            {rows === null ? Array.from({ length: 5 }).map((_, i) => <tr key={i}>{cols.map((_, j) => <td key={j}><Skeleton className="h-4 w-full max-w-[10rem]" /></td>)}</tr>)
              : rows.length === 0 ? <tr><td colSpan={cols.length}>{emptyBox}</td></tr>
              : rows.map((r) => (
                <tr key={rowKey(r)} {...click(r)} className={`${onRowClick ? 'cursor-pointer hover:bg-ink/[.03] focus-visible:bg-ink/[.03]' : ''} ${rowClass?.(r) ?? ''}`}>
                  {cols.map((c, i) => <td key={i} className={c.end || c.actions ? 'text-end' : ''} onClick={c.actions ? (e) => e.stopPropagation() : undefined}>{c.cell(r)}</td>)}
                </tr>))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-ink/10 md:hidden">
        {rows === null ? Array.from({ length: 4 }).map((_, i) => <li key={i} className="space-y-2 p-4"><Skeleton className="h-5 w-40" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-2/3" /></li>)
          : rows.length === 0 ? <li>{emptyBox}</li>
          : rows.map((r) => (
            <li key={rowKey(r)} {...click(r)} className={`space-y-2 p-4 ${onRowClick ? 'cursor-pointer active:bg-ink/[.04]' : ''} ${rowClass?.(r) ?? ''}`}>
              <div className="font-semibold">{primary.cell(r)}</div>
              {rest.map((c, i) => <div key={i} className="flex items-start justify-between gap-3 text-sm"><span className="shrink-0 text-ink/50">{c.header}</span><span className="min-w-0 text-end">{c.cell(r)}</span></div>)}
              {actions && <div className="flex flex-wrap justify-end gap-1.5 pt-1" onClick={(e) => e.stopPropagation()}>{actions.cell(r)}</div>}
            </li>))}
      </ul>
    </>
  );
}
