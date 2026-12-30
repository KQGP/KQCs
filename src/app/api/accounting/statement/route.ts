import { csvCell } from '@/lib/csv';
import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { D, fmt } from '@/lib/money';
import { statementLines, sumLines } from '@/lib/statements';
import { orgIssuer } from '@/lib/brand';
import { publicError } from '@/lib/errors';
import { cardLabel } from '@/lib/card-no';
export const dynamic = 'force-dynamic';

type CompanySummary = {
  name: string;
  contact_email: string;
  issued: Prisma.Decimal;
  voided: Prisma.Decimal;
  unspent: Prisma.Decimal;
  passes: number;
};

type RestaurantSummary = {
  name: string;
  code: string | null;
  opening: Prisma.Decimal;
  closing: Prisma.Decimal;
  payouts: { id: string; number: number; at: string; amount: number | string; note: string | null }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const u = new URL(req.url).searchParams;
    const kind = u.get('kind') === 'restaurant' ? 'restaurant' : 'company';
    const id = u.get('id') ?? '';
    const { start, end, from, to } = parseRange(u.get('from'), u.get('to'));
    const issuer = orgIssuer();
    let entity: { name: string; sub: string };
    let extras: Record<string, unknown> = {};

    if (kind === 'company') {
      const [c] = await prisma.$queryRaw<CompanySummary[]>(Prisma.sql`
        SELECT
          c.name,
          c.contact_email,
          (SELECT COALESCE(SUM(t.amount), 0)
           FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id
           WHERE w.company_id = c.id AND t.type = 'ISSUANCE' AND t.status = 'APPROVED' AND t.created_at >= ${start} AND t.created_at <= ${end}) AS issued,
          (SELECT COALESCE(SUM(t.amount), 0)
           FROM transactions t JOIN guest_wallets w ON w.id = t.wallet_id
           WHERE w.company_id = c.id AND t.type = 'EXPIRY_VOID' AND t.status = 'APPROVED' AND t.created_at >= ${start} AND t.created_at <= ${end}) AS voided,
          (SELECT COALESCE(SUM(current_balance), 0)
           FROM guest_wallets
           WHERE company_id = c.id AND expires_at > NOW() AND status IN ('ACTIVE', 'SUSPENDED') AND COALESCE(stop_reason, '') <> 'CANCELLED') AS unspent,
          (SELECT COUNT(*)::int
           FROM guest_wallets
           WHERE company_id = c.id AND created_at >= ${start} AND created_at <= ${end}) AS passes
        FROM companies c
        WHERE c.id = ${id}::uuid
      `);
      if (!c) throw new Error('Company not found');
      entity = { name: c.name, sub: c.contact_email };
      extras = { creditIssued: fmt(c.issued), expiredOrVoided: fmt(c.voided), unspentNow: fmt(c.unspent), passesIssued: Number(c.passes ?? 0) };
    } else {
      const before = new Date(start.getTime() - 1);
      const [r] = await prisma.$queryRaw<RestaurantSummary[]>(Prisma.sql`
        SELECT
          r.name,
          r.code,
          (
            (SELECT COALESCE(SUM(CASE WHEN type = 'REVERSAL' THEN -amount ELSE amount END), 0)
             FROM transactions WHERE restaurant_id = r.id AND status = 'APPROVED' AND type IN ('REDEMPTION', 'REVERSAL') AND created_at <= ${before})
            -
            (SELECT COALESCE(SUM(amount), 0) FROM settlements WHERE restaurant_id = r.id AND voided_at IS NULL AND created_at <= ${before})
          ) AS opening,
          (
            (SELECT COALESCE(SUM(CASE WHEN type = 'REVERSAL' THEN -amount ELSE amount END), 0)
             FROM transactions WHERE restaurant_id = r.id AND status = 'APPROVED' AND type IN ('REDEMPTION', 'REVERSAL') AND created_at <= ${end})
            -
            (SELECT COALESCE(SUM(amount), 0) FROM settlements WHERE restaurant_id = r.id AND voided_at IS NULL AND created_at <= ${end})
          ) AS closing,
          (
            SELECT COALESCE(json_agg(json_build_object('id', s.id::text, 'number', s.number, 'at', s.created_at, 'amount', s.amount, 'note', s.note) ORDER BY s.created_at ASC), '[]'::json)
            FROM settlements s
            WHERE s.restaurant_id = r.id AND s.voided_at IS NULL AND s.created_at >= ${start} AND s.created_at <= ${end}
          ) AS payouts
        FROM restaurants r
        WHERE r.id = ${id}::uuid
      `);
      if (!r) throw new Error('Partner not found');
      const payouts = Array.isArray(r.payouts) ? r.payouts : [];
      entity = { name: r.name, sub: r.code ? `ID ${r.code}` : '' };
      extras = {
        opening: fmt(r.opening),
        closing: fmt(r.closing),
        payouts: payouts.map((p) => ({ id: p.id, number: p.number, at: p.at, amount: fmt(p.amount), note: p.note })),
        paidInPeriod: fmt(payouts.reduce((s, p) => s.plus(p.amount), D(0)))
      };
    }

    const lines = await statementLines(kind, id, start, end);
    const total = fmt(sumLines(lines));
    if (u.get('format') === 'csv') {
      const head = ['date', 'type', 'card_no', 'guest', 'id', 'partner', 'amount_sar'];
      const body = lines.map((l) => [l.at.toISOString(), l.kind, cardLabel(l.cardNo), l.guest, l.room, l.restaurant, l.amount]);
      return new NextResponse('\uFEFF' + [head, ...body, ['', '', '', '', 'TOTAL', total]].map((r) => r.map(csvCell).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="statement-${entity.name.replace(/[^\w-]+/g, '_')}-${from}_${to}.csv"` } });
    }
    return NextResponse.json({ kind, entity, from, to, issuer, lines: lines.map((l) => ({ ...l, at: l.at.toISOString() })), total, purchases: lines.filter((l) => l.kind === 'Purchase').length, extras });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
