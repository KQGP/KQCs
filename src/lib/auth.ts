import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { Prisma, Restaurant } from '@prisma/client';
import { prisma } from './db';
import { verifyStaffSession, verifyCashierSession } from './tokens';

export type Role = 'ADMIN' | 'ACCOUNTANT' | 'STAFF';
export type Session = { uid: string; name: string; role: Role };

/** Current staff member. Re-checks the database so disabling an account or changing a role takes effect immediately. */
export async function getSession(): Promise<Session | null> {
  const s = await verifyStaffSession(cookies().get('staff')?.value);
  if (!s) return null;
  if (s.uid === 'owner') return { uid: 'owner', name: 'Owner', role: 'ADMIN' };
  const u = await prisma.staffUser.findUnique({ where: { id: s.uid } });
  if (!u || !u.active) return null;
  return { uid: u.id, name: u.name, role: u.role };
}

export async function guard(roles: Role[]): Promise<{ s: Session; res?: undefined } | { res: NextResponse; s?: undefined }> {
  const s = await getSession();
  if (!s) return { res: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) };
  if (!roles.includes(s.role)) return { res: NextResponse.json({ error: 'You do not have permission for this' }, { status: 403 }) };
  return { s };
}

export async function cashierGuard(): Promise<{ r: Restaurant; res?: undefined } | { res: NextResponse; r?: undefined }> {
  const c = await verifyCashierSession(cookies().get('cashier')?.value);
  const bad = (m: string) => ({ res: NextResponse.json({ error: m }, { status: 401 }) });
  if (!c) return bad('Not signed in');
  const r = await prisma.restaurant.findUnique({ where: { id: c.rid } });
  if (!r || !r.active || r.sessionVersion !== c.sv) return bad('Signed out. Please sign in again.');
  return { r };
}

export async function audit(actor: { name: string; role: string }, action: string, target?: string, details?: Prisma.InputJsonValue) {
  try {
    await prisma.auditLog.create({ data: { actor: actor.name, actorRole: actor.role, action, target: target ?? null, details: details ?? undefined } });
  } catch (e) { console.error('audit failed', e); }
}

export const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim();
