import { SignJWT, importPKCS8 } from 'jose';
import { GoogleAuth } from 'google-auth-library';
import type { GuestWallet } from '@prisma/client';
import { fmt } from './money';
import { appUrl, orgName } from './brand';
import { scanCode } from './scancode';

export const googleConfigured = () => !!(process.env.GOOGLE_SERVICE_ACCOUNT_JSON && process.env.GOOGLE_WALLET_ISSUER_ID);
const creds = () => JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!) as { client_email: string; private_key: string };
const issuer = () => process.env.GOOGLE_WALLET_ISSUER_ID!;
const classId = () => `${issuer()}.kqcs_card`;
export const objectId = (w: Pick<GuestWallet, 'serialNumber'>) => `${issuer()}.${w.serialNumber}`;
const BASE = 'https://walletobjects.googleapis.com/walletobjects/v1';

const loc = (value: string) => ({ defaultValue: { language: 'en-US', value } });
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const when = (d: Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(d);

/** Single place that talks to Google (tests replace `http.request`). */
export const http = {
  request: async (o: { url: string; method: 'POST' | 'PATCH'; data: unknown }) => {
    const auth = new GoogleAuth({ credentials: creds(), scopes: ['https://www.googleapis.com/auth/wallet_object.issuer'] });
    return (await auth.getClient()).request(o);
  }
};
const status = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

/** The parts that change over time (balance, status, expiry, QR). Also used for live updates. */
export function dynamicFields(w: GuestWallet, companyName: string) {
  const expired = w.expiresAt.getTime() <= Date.now();
  const state = w.status === 'ACTIVE' && !expired ? 'ACTIVE' : w.status === 'EXPIRED' || expired ? 'EXPIRED' : 'INACTIVE';
  return {
    state,
    header: loc(cut(w.guestName, 30)),
    subheader: loc(cut(companyName, 30)),
    barcode: { type: 'QR_CODE', value: scanCode(w.id, w.qrVersion) },
    textModulesData: [
      { id: 'balance', header: 'BALANCE', body: `SAR ${fmt(w.currentBalance)}` },
      { id: 'valid', header: 'VALID UNTIL', body: when(w.expiresAt) }
    ],
    validTimeInterval: { end: { date: w.expiresAt.toISOString() } },
    linksModuleData: { uris: [{ id: 'card', uri: `${appUrl()}/pass/${w.passToken}`, description: 'Open my coupon' }] }
  };
}

/** The full pass object as stored at Google. */
export function objectBody(w: GuestWallet, companyName: string) {
  const hotel = cut(orgName(), 30);
  return {
    id: objectId(w), classId: classId(), cardTitle: loc(hotel), hexBackgroundColor: '#0b5d4b',
    ...(process.env.GOOGLE_WALLET_LOGO_URL ? { logo: { sourceUri: { uri: process.env.GOOGLE_WALLET_LOGO_URL }, contentDescription: loc(hotel) } } : {}),
    ...dynamicFields(w, companyName)
  };
}

/** Make sure the class and this guest's pass exist at Google, and are up to date. */
export async function upsertObject(w: GuestWallet, companyName: string) {
  try { await http.request({ url: `${BASE}/genericClass`, method: 'POST', data: { id: classId() } }); } catch (e) { if (status(e) !== 409) throw e; }
  try { await http.request({ url: `${BASE}/genericObject`, method: 'POST', data: objectBody(w, companyName) }); }
  catch (e) {
    if (status(e) !== 409) throw e; // already exists: refresh it instead
    await http.request({ url: `${BASE}/genericObject/${encodeURIComponent(objectId(w))}`, method: 'PATCH', data: dynamicFields(w, companyName) });
  }
}

/** A short signed link that only points at the stored pass (the full pass is far too long for a link). */
export async function saveJwt(w: Pick<GuestWallet, 'serialNumber'>): Promise<string> {
  const c = creds();
  const key = await importPKCS8(c.private_key, 'RS256');
  return new SignJWT({ iss: c.client_email, aud: 'google', typ: 'savetowallet', origins: [appUrl()], payload: { genericObjects: [{ id: objectId(w) }] } })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setIssuedAt().sign(key);
}

/** The "Add to Google Wallet" link: https://pay.google.com/gp/v/save/<signed JWT>. */
export async function googleSaveUrl(w: GuestWallet, companyName: string): Promise<string> {
  await upsertObject(w, companyName);
  return `https://pay.google.com/gp/v/save/${await saveJwt(w)}`;
}

/** Live update of a pass the guest already saved. 404 just means it is not saved (any more). */
export async function googlePatch(w: GuestWallet, companyName: string) {
  try { await http.request({ url: `${BASE}/genericObject/${encodeURIComponent(objectId(w))}`, method: 'PATCH', data: dynamicFields(w, companyName) }); }
  catch (e) { if (status(e) !== 404) throw e; }
}
