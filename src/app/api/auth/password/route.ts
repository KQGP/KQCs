import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { signStaffSession } from '@/lib/tokens';
import { passwordVersion } from '@/lib/password-version';
import { audit, guard, invalidateStaffCache } from '@/lib/auth';

export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'ACCOUNTANT', 'STAFF']); if (g.res) return g.res;
  if (g.s.uid === 'owner') return NextResponse.json({ error: 'The owner password is set in Vercel (OWNER_PASSWORD).' }, { status: 400 });
  const { current, next } = await req.json().catch(() => ({}));
  if (String(next ?? '').length < 8) return NextResponse.json({ error: 'New password must be at least 8 characters' }, { status: 400 });
  const u = await prisma.staffUser.findUnique({ where: { id: g.s.uid } });
  if (!u || !(await bcrypt.compare(String(current ?? ''), u.passwordHash))) return NextResponse.json({ error: 'Current password is wrong' }, { status: 400 });
  const passwordHash = await bcrypt.hash(String(next), 10);
  await prisma.staffUser.update({ where: { id: u.id }, data: { passwordHash } });
  invalidateStaffCache(u.id);
  await audit(g.s, 'staff.change_own_password', u.username);
  const res = NextResponse.json({ ok: true });
  res.cookies.set('staff', await signStaffSession(u.id, u.role, false, passwordVersion(passwordHash)), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
  return res;
}
