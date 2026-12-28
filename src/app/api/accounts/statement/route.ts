import { NextResponse } from 'next/server';
import { guard } from '@/lib/auth';
import { isKind, statement } from '@/lib/accounts';
import { csvResponse } from '@/lib/csv';
import { orgIssuer } from '@/lib/brand';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const u = new URL(req.url).searchParams;
    const kind = u.get('kind');
    if (!isKind(kind)) throw new Error('Account not found');
    const st = await statement(kind, u.get('id') ?? '', u.get('from'), u.get('to'));
    if (u.get('format') !== 'csv') return NextResponse.json({ ...st, issuer: orgIssuer() });
    return csvResponse([
      ['date', 'type', 'guest', 'id', 'partner', 'reference', 'amount_sar', 'balance_sar'],
      ['', 'OPENING', '', '', '', '', '', st.opening],
      ...st.lines.map((l) => [l.at, l.voided ? 'VOIDED PAYMENT' : l.type, l.guest, l.room, l.partner, l.reference, l.amount, l.balance]),
      ['', 'CLOSING', '', '', '', '', '', st.closing]
    ], `statement-${kind}-${st.account.id.slice(0, 8)}-${st.from}_${st.to}.csv`);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 400 });
  }
}
