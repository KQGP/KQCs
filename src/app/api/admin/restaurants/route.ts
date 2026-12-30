import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { audit, guard, invalidateCashierCache } from '@/lib/auth';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

const KINDS = ['RESTAURANT', 'GROCERY', 'FUEL', 'OTHER'] as const;
type Kind = (typeof KINDS)[number];
const CODE = /^[A-Za-z0-9_-]{1,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (e: any) => NextResponse.json({ error: publicError(e) }, { status: 400 });

async function checkCode(code: string, selfId?: string) {
  if (!CODE.test(code) || UUID.test(code)) throw new Error('ID can only use letters, numbers, - and _ (max 20)');
  const other = await prisma.restaurant.findUnique({ where: { code } });
  if (other && other.id !== selfId) throw new Error('That ID is already used');
}

export async function GET() {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const rs = await prisma.restaurant.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, code: true, name: true, kind: true, archivedAt: true, active: true, payableBalance: true,
      _count: { select: { transactions: true, settlements: true, users: true } }
    }
  });
  return NextResponse.json(rs.map((r) => ({ id: r.id, code: r.code, name: r.name, kind: r.kind, archived: !!r.archivedAt, active: r.active, payable: fmt(r.payableBalance), users: r._count.users, used: r._count.transactions + r._count.settlements > 0 })));
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const name = String(b.name ?? '').trim();
    const pin = String(b.pin ?? '');
    if (!name) throw new Error('Name is required');
    if (pin.length < 6 || pin.length > 20) throw new Error('Password must be 6 to 20 characters');
    let code = String(b.code ?? '').trim();
    if (code) await checkCode(code);
    else {
      const all = await prisma.restaurant.findMany({ select: { code: true } });
      code = String(Math.max(0, ...all.map((x) => (/^\d+$/.test(x.code ?? '') ? Number(x.code) : 0))) + 1);
    }
    const kind: Kind = KINDS.includes(b.kind) ? b.kind : 'RESTAURANT';
    const r = await prisma.restaurant.create({ data: { name, code, kind, pinCode: await bcrypt.hash(pin, 10) } });
    await audit(g.s, 'restaurant.create', `${r.name} (ID ${r.code})`);
    return NextResponse.json({ id: r.id, code: r.code, name: r.name });
  } catch (e) { return fail(e); }
}

export async function PATCH(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const cur = await prisma.restaurant.findUnique({ where: { id: String(b.id) } });
    if (!cur) throw new Error('Partner not found');
    const data: { name?: string; code?: string; kind?: Kind; pinCode?: string; active?: boolean; sessionVersion?: { increment: number } } = {};
    const actions: string[] = [];
    if (b.name !== undefined) { const n = String(b.name).trim(); if (!n) throw new Error('Name is required'); if (n !== cur.name) { data.name = n; actions.push('restaurant.rename'); } }
    if (b.kind !== undefined && b.kind !== cur.kind) { if (!KINDS.includes(b.kind)) throw new Error('Invalid type'); data.kind = b.kind; actions.push('restaurant.change_type'); }
    if (b.code !== undefined) { const c = String(b.code).trim(); if (c !== cur.code) { await checkCode(c, cur.id); data.code = c; actions.push('restaurant.change_id'); } }
    if (b.pin !== undefined) {
      const pin = String(b.pin);
      if (pin.length < 6 || pin.length > 20) throw new Error('Password must be 6 to 20 characters');
      data.pinCode = await bcrypt.hash(pin, 10); data.sessionVersion = { increment: 1 }; actions.push('restaurant.reset_password');
    }
    if (b.active !== undefined && !!b.active !== cur.active) {
      if (b.active && cur.archivedAt) throw new Error('This partner is archived. Ask the owner to restore it first.'); data.active = !!b.active; data.sessionVersion = { increment: 1 }; actions.push(b.active ? 'restaurant.enable' : 'restaurant.disable'); }
    if (!actions.length) return NextResponse.json({ ok: true });
    await prisma.restaurant.update({ where: { id: cur.id }, data });
    invalidateCashierCache(cur.id);
    for (const a of actions) await audit(g.s, a, `${cur.name} (ID ${cur.code})`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

export async function DELETE(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const { id } = await req.json();
    const r = await prisma.restaurant.findUnique({ where: { id: String(id) }, include: { _count: { select: { transactions: true, settlements: true } } } });
    if (!r) throw new Error('Partner not found');
    if (r._count.transactions + r._count.settlements > 0) throw new Error('This partner has history, so it cannot be deleted. Disable it instead.');
    await prisma.restaurant.delete({ where: { id: r.id } });
    invalidateCashierCache(r.id);
    await audit(g.s, 'restaurant.delete', `${r.name} (ID ${r.code})`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
