import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/db';
import { signStaffSession } from '@/lib/tokens';
import { passwordVersion } from '@/lib/password-version';
import { audit, clientIp } from '@/lib/auth';
import { clearFailures, isBlocked, recordFailure } from '@/lib/throttle';
import { ownerPassword } from '@/lib/brand';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
const HOME = { ADMIN: '/reception', ACCOUNTANT: '/erp', STAFF: '/reception' } as const;

export async function POST(req: Request) {
  if (!process.env.JWT_SECRET) return NextResponse.json({ error: 'Server is missing JWT_SECRET' }, { status: 500 });
  const { username, password, remember } = await req.json().catch(() => ({}));
  const uname = String(username ?? '').trim().toLowerCase().slice(0, 64);
  const pw = String(password ?? '');
  const ipKeys = [`staff:ip:${clientIp(req)}`], userKeys = [`staff:user:${uname}`];
  const keys = [...ipKeys, ...userKeys];
  // Strict per address, looser per username, so a stranger cannot easily lock a colleague out.
  if ((await isBlocked(ipKeys)) || (await isBlocked(userKeys, 50))) return NextResponse.json({ error: 'Too many attempts. Try again in 5 minutes.' }, { status: 429 });

  let uid = '', name = '', pv = '', role: 'ADMIN' | 'ACCOUNTANT' | 'STAFF' | null = null;
  if (uname === 'owner') {
    const expected = ownerPassword();
    if (expected && crypto.timingSafeEqual(sha(pw), sha(expected))) { uid = 'owner'; name = 'Owner'; role = 'ADMIN'; pv = passwordVersion(expected); }
  } else if (uname) {
    const u = await prisma.staffUser.findUnique({ where: { username: uname } });
    // compare even when the user is missing, so timing does not reveal which usernames exist
    const ok = await bcrypt.compare(pw, u?.passwordHash ?? '$2a$10$GGw1l2HtmViR/Zgut0trqOgbUAIGbvvVaUciqRMJjjOZrsbJEbKWu');
    if (u && u.active && ok) { uid = u.id; name = u.name; role = u.role; pv = passwordVersion(u.passwordHash); }
  }
  if (!role) {
    await recordFailure(keys);
    return NextResponse.json({ error: 'Wrong username or password' }, { status: 401 });
  }
  await clearFailures(keys);
  await audit({ name, role }, 'auth.login');
  const res = NextResponse.json({ ok: true, home: HOME[role] });
  res.cookies.set('staff', await signStaffSession(uid, role, !!remember, pv), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', ...(remember ? { maxAge: 30 * 86400 } : {}) });
  return res;
}
