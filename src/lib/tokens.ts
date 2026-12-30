import { SignJWT, jwtVerify } from 'jose';

const key = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 12) throw new Error('JWT_SECRET is missing or too short (use: openssl rand -hex 32)');
  return new TextEncoder().encode(s);
};
const sign = (payload: Record<string, unknown>, exp?: string) => {
  let j = new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuedAt();
  if (exp) j = j.setExpirationTime(exp);
  return j.sign(key());
};
const verify = async (t?: string) => {
  if (!t) return null;
  try { return (await jwtVerify(t, key(), { algorithms: ['HS256'] })).payload; } catch { return null; }
};

/** Static QR content. `v` is bumped when reception replaces the QR; older versions stop working. */
export const signPassToken = (serial: string, v = 1) => sign({ sn: serial, v });
export async function verifyPassToken(token: string) {
  const p = await verify(token);
  if (!p || typeof p.sn !== 'string') return null;
  return { sn: p.sn, v: typeof p.v === 'number' ? p.v : 1 };
}

/** `uid` / `uv` are set when a partner's extra user signed in, not the main sign-in. */
export type PartnerUserRef = { id: string; sv: number };
export type PartnerSession = { rid: string; sv: number; user?: PartnerUserRef };
const userClaims = (u?: PartnerUserRef) => (u ? { pu: u.id, pv: u.sv } : {});
const readSession = (rid: string, p: Record<string, unknown>): PartnerSession => ({
  rid, sv: typeof p.sv === 'number' ? p.sv : 0,
  user: typeof p.pu === 'string' ? { id: p.pu, sv: typeof p.pv === 'number' ? p.pv : 0 } : undefined
});

export const signCashierSession = (rid: string, sv: number, remember = false, user?: PartnerUserRef) => sign({ rid, sv, ...userClaims(user) }, remember ? '30d' : '12h');
export async function verifyCashierSession(cookie?: string) {
  const p = await verify(cookie);
  return p && typeof p.rid === 'string' ? readSession(p.rid, p) : null;
}

/** `pv` is a fingerprint of the password at sign-in, so changing the password ends older sessions. */
export const signStaffSession = (uid: string, role: string, remember = false, pv = '') => sign({ uid, role, pv }, remember ? '30d' : '12h');
export async function verifyStaffSession(cookie?: string) {
  const p = await verify(cookie);
  return p && typeof p.uid === 'string' ? { uid: p.uid, role: String(p.role), pv: typeof p.pv === 'string' ? p.pv : '' } : null;
}

/** Cashier terminal (ESP32). A different claim name than the browser session, so one can't be used as the other. */
export const signTerminal = (rid: string, sv: number, user?: PartnerUserRef) => sign({ trid: rid, sv, ...userClaims(user) }, '365d');
export async function verifyTerminal(token?: string) {
  const p = await verify(token);
  return p && typeof p.trid === 'string' ? readSession(p.trid, p) : null;
}
