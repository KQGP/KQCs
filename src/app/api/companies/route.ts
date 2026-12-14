import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { audit, guard } from '@/lib/auth';
import { syncWallets } from '@/lib/wallet-sync';
export const dynamic = 'force-dynamic';
const fail = (e: any) => NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT', 'STAFF']); if (g.res) return g.res;
  const onlyActive = new URL(req.url).searchParams.get('active') === '1';
  const live = { status: 'ACTIVE' as const, expiresAt: { gt: new Date() } };
  const [c, agg, stopped] = await Promise.all([
    prisma.company.findMany({ where: onlyActive ? { active: true } : {}, orderBy: { name: 'asc' }, include: { _count: { select: { wallets: true, invoices: true } } } }),
    prisma.guestWallet.groupBy({ by: ['companyId'], where: live, _sum: { currentBalance: true }, _count: true }),
    prisma.guestWallet.groupBy({ by: ['companyId'], where: { status: 'SUSPENDED', stopReason: 'COMPANY' }, _count: true })
  ]);
  return NextResponse.json(c.map((x) => ({
    id: x.id, name: x.name, contactEmail: x.contactEmail, creditLimit: fmt(x.creditLimit), active: x.active, passes: x._count.wallets, hasInvoices: x._count.invoices > 0, archived: !!x.archivedAt,
    outstanding: fmt(agg.find((a) => a.companyId === x.id)?._sum.currentBalance ?? 0),
    liveCards: agg.find((a) => a.companyId === x.id)?._count ?? 0,
    stoppedByCompany: stopped.find((a) => a.companyId === x.id)?._count ?? 0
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
    if (c._count.wallets + c._count.invoices > 0) throw new Error('This company has passes or invoices, so it cannot be deleted. Disable it instead.');
    await prisma.company.delete({ where: { id: c.id } });
    await audit(g.s, 'company.delete', c.name);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
