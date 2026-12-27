import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { audit, guard } from '@/lib/auth';
import { syncWallets } from '@/lib/wallet-sync';
export const dynamic = 'force-dynamic';
const fail = (e: any) => NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });

type CompanyRow = {
  id: string;
  name: string;
  contact_email: string;
  credit_limit: Prisma.Decimal;
  active: boolean;
  archived_at: Date | null;
  passes: number;
  invoices: number;
  outstanding: Prisma.Decimal;
  live_cards: number;
  stopped_by_company: number;
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT', 'STAFF']); if (g.res) return g.res;
  const sp = new URL(req.url).searchParams;
  const onlyActive = sp.get('active') === '1';
  if (sp.get('lite') === '1') {
    const list = await prisma.company.findMany({
      where: onlyActive ? { active: true } : undefined,
      orderBy: { name: 'asc' },
      select: { id: true, name: true, active: true, archivedAt: true }
    });
    return NextResponse.json(list.map((c) => ({ id: c.id, name: c.name, active: c.active, archived: !!c.archivedAt })));
  }
  const whereSql = onlyActive ? Prisma.sql`WHERE c.active = TRUE` : Prisma.empty;
  const rows = await prisma.$queryRaw<CompanyRow[]>(Prisma.sql`
    SELECT
      c.id::text AS id,
      c.name,
      c.contact_email,
      c.credit_limit,
      c.active,
      c.archived_at,
      COALESCE(w.passes, 0)::int AS passes,
      COALESCE(inv.cnt, 0)::int AS invoices,
      COALESCE(w.outstanding, 0) AS outstanding,
      COALESCE(w.live_cards, 0)::int AS live_cards,
      COALESCE(w.stopped_by_company, 0)::int AS stopped_by_company
    FROM companies c
    LEFT JOIN (
      SELECT
        company_id,
        COUNT(*)::int AS passes,
        COALESCE(SUM(current_balance) FILTER (
          WHERE expires_at > NOW() AND status IN ('ACTIVE', 'SUSPENDED') AND COALESCE(stop_reason, '') <> 'CANCELLED'
        ), 0) AS outstanding,
        (COUNT(*) FILTER (WHERE status = 'ACTIVE' AND expires_at > NOW()))::int AS live_cards,
        (COUNT(*) FILTER (WHERE status = 'SUSPENDED' AND stop_reason = 'COMPANY'))::int AS stopped_by_company
      FROM guest_wallets
      GROUP BY company_id
    ) w ON w.company_id = c.id
    LEFT JOIN (
      SELECT company_id, COUNT(*)::int AS cnt
      FROM invoices
      GROUP BY company_id
    ) inv ON inv.company_id = c.id
    ${whereSql}
    ORDER BY c.name ASC
  `);
  return NextResponse.json(rows.map((x) => ({
    id: x.id, name: x.name, contactEmail: x.contact_email, creditLimit: fmt(x.credit_limit), active: x.active,
    passes: x.passes, hasInvoices: x.invoices > 0, archived: !!x.archived_at,
    outstanding: fmt(x.outstanding),
    liveCards: x.live_cards,
    stoppedByCompany: x.stopped_by_company
  })));
}

async function uniqueName(name: string, selfId?: string) {
  const other = await prisma.company.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  if (other && other.id !== selfId) throw new Error('A company with this name already exists');
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const name = String(b.name ?? '').trim();
    if (!name) throw new Error('Name is required');
    if (b.creditLimit !== undefined && b.creditLimit !== '' && !(Number(b.creditLimit) >= 0)) throw new Error('Invalid credit limit');
    await uniqueName(name);
    const c = await prisma.company.create({ data: { name, contactEmail: String(b.contactEmail ?? '').trim(), creditLimit: Number(b.creditLimit) > 0 ? String(b.creditLimit) : '0' } });
    await audit(g.s, 'company.create', c.name);
    return NextResponse.json({ id: c.id });
  } catch (e) { return fail(e); }
}

/** Disabling can also stop all the company's live cards; enabling can resume the cards that disabling stopped. */
export async function PATCH(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const cur = await prisma.company.findUnique({ where: { id: String(b.id) } });
    if (!cur) throw new Error('Company not found');
    const data: { name?: string; creditLimit?: string; contactEmail?: string; active?: boolean } = {};
    const actions: string[] = [];
    if (b.name !== undefined) { const n = String(b.name).trim(); if (!n) throw new Error('Name is required'); if (n !== cur.name) { await uniqueName(n, cur.id); data.name = n; actions.push('company.rename'); } }
    if (b.contactEmail !== undefined) { data.contactEmail = String(b.contactEmail).trim(); actions.push('company.update'); }
    if (b.creditLimit !== undefined) { if (!(Number(b.creditLimit) >= 0)) throw new Error('Invalid credit limit'); data.creditLimit = String(b.creditLimit); actions.push('company.update'); }
    let cards = 0;
    let changed: string[] = [];
    const now = new Date();
    if (b.active !== undefined && !!b.active !== cur.active) {
      if (b.active && cur.archivedAt) throw new Error('This company is archived. Ask the owner to restore it first.');
      data.active = !!b.active;
      actions.push(b.active ? 'company.enable' : 'company.disable');
    }
    if (!actions.length) return NextResponse.json({ ok: true, cards: 0 });
    await prisma.$transaction(async (tx) => {
      await tx.company.update({ where: { id: cur.id }, data });
      if (data.active === false && b.stopCards) {
        changed = (await tx.guestWallet.findMany({ where: { companyId: cur.id, status: 'ACTIVE' }, select: { id: true } })).map((x) => x.id);
        cards = (await tx.guestWallet.updateMany({ where: { companyId: cur.id, status: 'ACTIVE' }, data: { status: 'SUSPENDED', stopReason: 'COMPANY', updatedAt: now } })).count;
      }
      if (data.active === true && b.resumeCards) {
        changed = (await tx.guestWallet.findMany({ where: { companyId: cur.id, status: 'SUSPENDED', stopReason: 'COMPANY', expiresAt: { gt: now } }, select: { id: true } })).map((x) => x.id);
        cards = (await tx.guestWallet.updateMany({ where: { companyId: cur.id, status: 'SUSPENDED', stopReason: 'COMPANY', expiresAt: { gt: now } }, data: { status: 'ACTIVE', stopReason: null, updatedAt: now } })).count;
      }
    }, { maxWait: 10_000, timeout: 20_000 });
    syncWallets(changed);
    for (const a of new Set(actions)) await audit(g.s, a, cur.name, a === 'company.disable' || a === 'company.enable' ? { cardsChanged: cards } : undefined);
    return NextResponse.json({ ok: true, cards });
  } catch (e) { return fail(e); }
}

export async function DELETE(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const { id } = await req.json();
    const c = await prisma.company.findUnique({ where: { id: String(id) }, include: { _count: { select: { wallets: true, invoices: true } } } });
    if (!c) throw new Error('Company not found');
    if (c._count.wallets + c._count.invoices > 0) throw new Error('This company has coupons or invoices, so it cannot be deleted. Disable it instead.');
    await prisma.company.delete({ where: { id: c.id } });
    await audit(g.s, 'company.delete', c.name);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
