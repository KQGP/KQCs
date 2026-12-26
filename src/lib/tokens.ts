import { SignJWT, jwtVerify } from 'jose';

const key = () => new TextEncoder().encode(process.env.JWT_SECRET!);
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

export const signCashierSession = (rid: string, sv: number, remember = false) => sign({ rid, sv }, remember ? '30d' : '12h');
export async function verifyCashierSession(cookie?: string) {
  const p = await verify(cookie);
  return p && typeof p.rid === 'string' ? { rid: p.rid, sv: typeof p.sv === 'number' ? p.sv : 0 } : null;
}

export const signStaffSession = (uid: string, role: string, remember = false) => sign({ uid, role }, remember ? '30d' : '12h');
export async function verifyStaffSession(cookie?: string) {
  const p = await verify(cookie);
  return p && typeof p.uid === 'string' ? { uid: p.uid, role: String(p.role) } : null;
}

/** Cashier terminal (ESP32). A different claim name than the browser session, so one can't be used as the other. */
export const signTerminal = (rid: string, sv: number) => sign({ trid: rid, sv }, '365d');
export async function verifyTerminal(token?: string) {
  const p = await verify(token);
  return p && typeof p.trid === 'string' ? { rid: p.trid, sv: typeof p.sv === 'number' ? p.sv : 0 } : null;
}
