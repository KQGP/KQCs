import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { audit, guard, invalidatePartnerUserCache } from '@/lib/auth';
import { USERNAME } from '@/lib/merchant-login';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (e: unknown) => NextResponse.json({ error: publicError(e) }, { status: 400 });
const checkPassword = (p: string) => { if (p.length < 6 || p.length > 20) throw new Error('Password must be 6 to 20 characters'); };

async function findUser(id: unknown) {
  const u = UUID.test(String(id)) ? await prisma.partnerUser.findUnique({ where: { id: String(id) }, include: { restaurant: { select: { name: true } } } }) : null;
  if (!u) throw new Error('User not found');
  return u;
}

export async function GET(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const partnerId = new URL(req.url).searchParams.get('partnerId') ?? '';
  if (!UUID.test(partnerId)) return NextResponse.json([]);
  const users = await prisma.partnerUser.findMany({ where: { restaurantId: partnerId }, orderBy: { createdAt: 'asc' }, select: { id: true, username: true, name: true, active: true } });
  return NextResponse.json(users);
}

export async function POST(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const username = String(b.username ?? '').trim().toLowerCase();
    const name = String(b.name ?? '').trim();
    const password = String(b.password ?? '');
    if (!name) throw new Error('Name is required');
    if (!USERNAME.test(username)) throw new Error('Username: 2 to 30 English letters, numbers, dot, - or _');
    checkPassword(password);
    const partner = UUID.test(String(b.partnerId)) ? await prisma.restaurant.findUnique({ where: { id: String(b.partnerId) } }) : null;
    if (!partner) throw new Error('Partner not found');
    if (partner.archivedAt) throw new Error('This partner is archived. Ask the owner to restore it first.');
    if (await prisma.partnerUser.findUnique({ where: { restaurantId_username: { restaurantId: partner.id, username } } })) throw new Error('That username is already used by this partner');
    if (await prisma.partnerUser.findFirst({ where: { restaurantId: partner.id, name: { equals: name, mode: 'insensitive' } } })) throw new Error('That name is already used by this partner');
    await prisma.partnerUser.create({ data: { restaurantId: partner.id, username, name, passwordHash: await bcrypt.hash(password, 10) } });
    await audit(g.s, 'partner_user.create', `${name} (${username}) · ${partner.name}`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

/** Enable, disable or reset the password. Any of them signs the user out everywhere. */
export async function PATCH(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const u = await findUser(b.id);
    const data: { active?: boolean; passwordHash?: string; sessionVersion: { increment: number } } = { sessionVersion: { increment: 1 } };
    const actions: string[] = [];
    if (b.password !== undefined) { checkPassword(String(b.password)); data.passwordHash = await bcrypt.hash(String(b.password), 10); actions.push('partner_user.reset_password'); }
    if (b.active !== undefined && !!b.active !== u.active) { data.active = !!b.active; actions.push(b.active ? 'partner_user.enable' : 'partner_user.disable'); }
    if (!actions.length) return NextResponse.json({ ok: true });
    await prisma.partnerUser.update({ where: { id: u.id }, data });
    invalidatePartnerUserCache(u.id);
    for (const a of actions) await audit(g.s, a, `${u.name} (${u.username}) · ${u.restaurant.name}`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

/** Past sales keep the person's name, so deleting a user loses no history. */
export async function DELETE(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  try {
    const u = await findUser((await req.json()).id);
    await prisma.partnerUser.delete({ where: { id: u.id } });
    invalidatePartnerUserCache(u.id);
    await audit(g.s, 'partner_user.delete', `${u.name} (${u.username}) · ${u.restaurant.name}`);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
