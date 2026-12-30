import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { audit, guard, invalidateStaffCache } from '@/lib/auth';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';
const ROLES = ['ADMIN', 'ACCOUNTANT', 'STAFF'] as const;
type R = (typeof ROLES)[number];
const OWNER_ONLY = 'Only the owner can create, change or remove administrator accounts.';
const fail = (e: any) => NextResponse.json({ error: publicError(e) }, { status: 400 });

export async function GET() {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const u = await prisma.staffUser.findMany({ orderBy: { createdAt: 'asc' } });
  return NextResponse.json(u.map((x) => ({ id: x.id, username: x.username, name: x.name, role: x.role, active: x.active })));
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const username = String(b.username ?? '').trim().toLowerCase();
    const name = String(b.name ?? '').trim();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Username: 3-30 letters, numbers, . _ -');
    if (username === 'owner') throw new Error('"owner" is reserved');
    if (!name) throw new Error('Name is required');
    if (String(b.password ?? '').length < 8) throw new Error('Password must be at least 8 characters');
    if (!ROLES.includes(b.role)) throw new Error('Choose a role');
    if (b.role === 'ADMIN' && g.s.uid !== 'owner') throw new Error(OWNER_ONLY);
    if (await prisma.staffUser.findUnique({ where: { username } })) throw new Error('That username is taken');
    const u = await prisma.staffUser.create({ data: { username, name, role: b.role as R, passwordHash: await bcrypt.hash(String(b.password), 10) } });
    await audit(g.s, 'staff.create', `${u.name} (${u.username}, ${u.role})`);
    return NextResponse.json({ id: u.id });
  } catch (e) { return fail(e); }
}

export async function PATCH(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const cur = await prisma.staffUser.findUnique({ where: { id: String(b.id) } });
    if (!cur) throw new Error('User not found');
    if ((cur.role === 'ADMIN' || b.role === 'ADMIN') && g.s.uid !== 'owner' && cur.id !== g.s.uid) throw new Error(OWNER_ONLY);
    if (b.role === 'ADMIN' && cur.role !== 'ADMIN' && g.s.uid !== 'owner') throw new Error(OWNER_ONLY);
    const data: { name?: string; role?: R; active?: boolean; passwordHash?: string } = {};
    const actions: string[] = [];
    if (b.name !== undefined && String(b.name).trim() && String(b.name).trim() !== cur.name) { data.name = String(b.name).trim(); actions.push('staff.rename'); }
    if (b.role !== undefined && b.role !== cur.role) {
      if (!ROLES.includes(b.role)) throw new Error('Invalid role');
      if (cur.id === g.s.uid) throw new Error('You cannot change your own role');
      data.role = b.role; actions.push('staff.change_role');
    }
    if (b.active !== undefined && !!b.active !== cur.active) {
      if (cur.id === g.s.uid) throw new Error('You cannot disable your own account');
      data.active = !!b.active; actions.push(b.active ? 'staff.enable' : 'staff.disable');
    }
    if (b.password !== undefined) {
      if (String(b.password).length < 8) throw new Error('Password must be at least 8 characters');
      data.passwordHash = await bcrypt.hash(String(b.password), 10); actions.push('staff.reset_password');
    }
    if (!actions.length) return NextResponse.json({ ok: true });
    await prisma.staffUser.update({ where: { id: cur.id }, data });
    invalidateStaffCache(cur.id);
    for (const a of actions) await audit(g.s, a, `${cur.name} (${cur.username})`, a === 'staff.change_role' ? { to: data.role as string } : undefined);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

/** Owner only: remove an account for good. The audit log keeps the name as text, so history is not lost. */
export async function DELETE(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    if (g.s.uid !== 'owner') throw new Error('Only the owner can delete accounts.');
    const { id } = await req.json();
    const u = await prisma.staffUser.findUnique({ where: { id: String(id) } });
    if (!u) throw new Error('User not found');
    await prisma.staffUser.delete({ where: { id: u.id } });
    invalidateStaffCache(u.id);
    await audit(g.s, 'staff.delete', `${u.name} (${u.username}, ${u.role})`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
