import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { passwordVersion } from './password-version';
import { ownerPassword } from './brand';
import { verifyStaffSession, verifyCashierSession, verifyTerminal, type PartnerSession } from './tokens';

export type Role = 'ADMIN' | 'ACCOUNTANT' | 'STAFF';
export type Session = { uid: string; name: string; role: Role };
export type CashierMerchant = { id: string; name: string; active: boolean; sessionVersion: number; payableBalance: Prisma.Decimal };
/** The signed-in partner. `userName` is set for extra users; `actor` is the name written on sales and undos. */
export type SignedInPartner = CashierMerchant & { userName: string | null; actor: string };
type CachedUser = { restaurantId: string; name: string; active: boolean; sessionVersion: number };

type StaffEntry = Session & { pv: string };
type CacheEntry<T> = { value: T | null; exp: number };
const STAFF_TTL_MS = 30_000;
const CASHIER_TTL_MS = 15_000;
const g = globalThis as unknown as {
  __kqcsStaffCache?: Map<string, CacheEntry<StaffEntry>>;
  __kqcsCashierCache?: Map<string, CacheEntry<CashierMerchant>>;
  __kqcsUserCache?: Map<string, CacheEntry<CachedUser>>;
};
const staffCache: Map<string, CacheEntry<StaffEntry>> = (g.__kqcsStaffCache ??= new Map<string, CacheEntry<StaffEntry>>());
const cashierCache: Map<string, CacheEntry<CashierMerchant>> = (g.__kqcsCashierCache ??= new Map<string, CacheEntry<CashierMerchant>>());

const userCache: Map<string, CacheEntry<CachedUser>> = (g.__kqcsUserCache ??= new Map<string, CacheEntry<CachedUser>>());

/** Call after disabling, deleting or resetting a partner's extra user. */
export function invalidatePartnerUserCache(id: string) {
  userCache.delete(id);
}

/** Call after disabling/updating a staff account or changing its password so changes take effect immediately. */
export function invalidateStaffCache(uid?: string) {
  if (uid) staffCache.delete(uid);
  else staffCache.clear();
}

/** Call after disabling a merchant or resetting its password/sessionVersion. */
export function invalidateCashierCache(rid?: string) {
  if (rid) cashierCache.delete(rid);
  else cashierCache.clear();
}

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): { hit: true; value: T | null } | { hit: false } {
  const e = map.get(key);
  if (!e) return { hit: false };
  if (Date.now() > e.exp) { map.delete(key); return { hit: false }; }
  return { hit: true, value: e.value };
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T | null, ttlMs: number) {
  if (map.size > 500) map.clear(); // bound memory on long-lived warm containers
  map.set(key, { value, exp: Date.now() + ttlMs });
}

/** Current staff member. Cached briefly in memory to cut one DB round-trip from every API request. */
export async function getSession(): Promise<Session | null> {
  const s = await verifyStaffSession((await cookies()).get('staff')?.value);
  if (!s) return null;
  if (s.uid === 'owner') return ownerPassword() && s.pv === passwordVersion(ownerPassword()) ? { uid: 'owner', name: 'Owner', role: 'ADMIN' } : null;
  const c = getCached<StaffEntry>(staffCache, s.uid);
  let val = c.hit ? c.value : null;
  if (!c.hit) {
    const u = await prisma.staffUser.findUnique({
      where: { id: s.uid },
      select: { id: true, name: true, role: true, active: true, passwordHash: true }
    });
    val = u && u.active ? { uid: u.id, name: u.name, role: u.role, pv: passwordVersion(u.passwordHash) } : null;
    setCached(staffCache, s.uid, val, STAFF_TTL_MS);
  }
  return val && val.pv === s.pv ? { uid: val.uid, name: val.name, role: val.role } : null;
}

export async function guard(roles: Role[]): Promise<{ s: Session; res?: undefined } | { res: NextResponse; s?: undefined }> {
  const s = await getSession();
  if (!s) return { res: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) };
  if (!roles.includes(s.role)) return { res: NextResponse.json({ error: 'You do not have permission for this' }, { status: 403 }) };
  return { s };
}

type MerchantGuard = { r: SignedInPartner; res?: undefined } | { res: NextResponse; r?: undefined };

/** The merchant behind a signed session, unless disabled or signed out since (password reset bumps sessionVersion). */
async function merchantGuard(c: PartnerSession | null): Promise<MerchantGuard> {
  const bad = (m: string) => ({ res: NextResponse.json({ error: m }, { status: 401 }) });
  if (!c) return bad('Not signed in');
  const cached = getCached<CashierMerchant>(cashierCache, c.rid);
  let r: CashierMerchant | null;
  if (cached.hit) {
    r = cached.value;
  } else {
    r = await prisma.restaurant.findUnique({
      where: { id: c.rid },
      select: { id: true, name: true, active: true, sessionVersion: true, payableBalance: true }
    });
    setCached(cashierCache, c.rid, r, CASHIER_TTL_MS);
  }
  if (!r || !r.active || r.sessionVersion !== c.sv) return bad('Signed out. Please sign in again.');
  let userName: string | null = null;
  if (c.user) {
    const hit = getCached<CachedUser>(userCache, c.user.id);
    let u: CachedUser | null;
    if (hit.hit) u = hit.value;
    else {
      u = await prisma.partnerUser.findUnique({ where: { id: c.user.id }, select: { restaurantId: true, name: true, active: true, sessionVersion: true } });
      setCached(userCache, c.user.id, u, CASHIER_TTL_MS);
    }
    if (!u || u.restaurantId !== r.id || !u.active || u.sessionVersion !== c.user.sv) return bad('Signed out. Please sign in again.');
    userName = u.name;
  }
  return { r: { ...r, userName, actor: userName ? `${r.name} · ${userName}` : r.name } };
}

export async function cashierGuard(): Promise<MerchantGuard> {
  return merchantGuard(await verifyCashierSession((await cookies()).get('cashier')?.value));
}

export async function terminalGuard(req: Request): Promise<MerchantGuard> {
  const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '');
  return bearer ? merchantGuard(await verifyTerminal(bearer)) : cashierGuard(); // the cashier web page signs in with its cookie
}

export async function audit(actor: { name: string; role: string }, action: string, target?: string, details?: Prisma.InputJsonValue) {
  const job = prisma.auditLog
    .create({ data: { actor: actor.name, actorRole: actor.role, action, target: target ?? null, details: details ?? undefined } })
    .then(() => undefined)
    .catch((e) => console.error('audit failed', e));
  waitUntil(job);
}

export const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim();
