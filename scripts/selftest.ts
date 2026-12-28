// Run with: npm run selftest   (no database needed)
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { NextRequest } from 'next/server';

process.env.JWT_SECRET = 'selftest-secret';
process.env.APP_URL = 'https://your-kqcs-name.example.com';
process.env.ORG_NAME = 'Grand Palace Hotel & Suites';
process.env.SMTP_HOST = 'smtp.example.com';
process.env.SMTP_FROM = 'Hotel <no-reply@example.com>';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'wallet@my-project.iam.gserviceaccount.com', private_key: privateKey });
process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000012345678';

let failed = 0;
const ok = (name: string, cond: boolean, extra = '') => { if (!cond) failed++; console.log(cond ? 'PASS' : 'FAIL', name, extra); };

(async () => {
  const { normalizePhone, isEmail, cleanEmail } = await import('../src/lib/contact');
  const { signPassToken, verifyPassToken, signStaffSession } = await import('../src/lib/tokens');
  const { buildPassEmail, emailConfigured } = await import('../src/lib/mailer');
  const { middleware } = await import('../src/middleware');

  // ---- phone / email cleanup ----
  const phones: [string, string | null][] = [
    ['0501234567', '966501234567'], ['501234567', '966501234567'], ['+966 50 123 4567', '966501234567'], ['00966501234567', '966501234567'],
    ['٠٥٠١٢٣٤٥٦٧', '966501234567'], ['+1 (415) 555-2671', '14155552671'], ['00971501234567', '971501234567'], ['12', null], ['abc', null], ['', null], ['1234567890123456', null]
  ];
  for (const [i, o] of phones) ok(`phone "${i}" -> ${o}`, normalizePhone(i) === o, String(normalizePhone(i)));
  ok('email ok', isEmail(cleanEmail('  Guest@Example.COM ')) && cleanEmail(' A@B.co ') === 'a@b.co');
  ok('email bad', !isEmail('guest@') && !isEmail('guest example.com') && !isEmail('@x.com'));

  // ---- QR tokens ----
  const t1 = await signPassToken('s1', 1), t2 = await signPassToken('s1', 2);
  ok('replaced QR gets a new version', (await verifyPassToken(t2))?.v === 2 && (await verifyPassToken(t1))?.v === 1 && t1 !== t2);
  ok('tampered token rejected', (await verifyPassToken(t1.slice(0, -3) + 'abc')) === null);

  // ---- Google Wallet ----
  const google = await import('../src/lib/google');
  const { googleSaveUrl, dynamicFields, objectBody, saveJwt, googlePatch, http } = google;
  const token = await signPassToken(crypto.randomUUID(), 12);
  const { scanCode, readScanCode } = await import('../src/lib/scancode');
  const wallet: any = { id: '11111111-2222-3333-4444-555555555555', qrVersion: 1, passToken: token, serialNumber: crypto.randomUUID(), guestName: 'محمد عبدالرحمن بن عبدالله العتيبي الكبير', status: 'ACTIVE', currentBalance: '75', expiresAt: new Date(Date.now() + 7 * 864e5), createdAt: new Date() };
  const company = 'شركة الإنشاءات والمقاولات المتحدة المحدودة جداً';
  const calls: { url: string; method: string; data: any }[] = [];
  let existing = false;
  http.request = (async (o: any) => {
    calls.push(o);
    const e = (st: number) => { throw { response: { status: st } }; };
    if (o.url.endsWith('/genericClass') && existing) e(409);
    if (o.url.endsWith('/genericObject') && existing) e(409);
    if (o.method === 'PATCH' && o.url.includes('/genericObject/') && o.__missing) e(404);
    return {} as any;
  }) as any;

  let url = await googleSaveUrl(wallet, company);
  const jwt = url.slice('https://pay.google.com/gp/v/save/'.length);
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  ok('Google link is short (limit ~1,800)', url.length < 1000, `length=${url.length}`);
  ok('Google link refers to the stored pass by id', payload.payload.genericObjects.length === 1 && payload.payload.genericObjects[0].id === `3388000000012345678.${wallet.serialNumber}` && !payload.payload.genericObjects[0].barcode);
  ok('Google JWT claims', payload.iss === 'wallet@my-project.iam.gserviceaccount.com' && payload.aud === 'google' && payload.typ === 'savetowallet' && payload.origins[0] === process.env.APP_URL);
  ok('first save: creates class then pass', calls.length === 2 && calls[0].url.endsWith('/genericClass') && calls[1].url.endsWith('/genericObject') && calls[1].method === 'POST');
  const body = calls[1].data;
  const code = scanCode(wallet.id, 1), read = readScanCode(code);
  ok('card QR is a short code, not a link', code.length === 38 && !code.includes('/') && !code.includes(token));
  ok('card code names its card and dies when the QR is replaced', read?.walletId === wallet.id && read!.matches(1) && !read!.matches(2));
  ok('tampered or foreign codes are refused', !readScanCode(code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'))?.matches(1) && readScanCode('KQ.abc') === null);
  ok('stored pass has QR, balance, expiry, link, state', body.barcode.value === scanCode(wallet.id, wallet.qrVersion) && body.barcode.type === 'QR_CODE' && body.textModulesData[0].body === 'SAR 75.00' && !!body.validTimeInterval.end.date && body.state === 'ACTIVE' && body.linksModuleData.uris[0].uri === `${process.env.APP_URL}/pass/${token}`);
  ok('stored pass ids', body.id === `3388000000012345678.${wallet.serialNumber}` && body.classId === '3388000000012345678.kqcs_card' && body.header.defaultValue.value.length <= 30);
  calls.length = 0; existing = true;
  url = await googleSaveUrl(wallet, company);
  ok('pass already exists: it is refreshed (PATCH), not duplicated', calls.map((c) => c.method).join() === 'POST,POST,PATCH' && url.startsWith('https://pay.google.com/gp/v/save/'));
  calls.length = 0;
  await googlePatch(wallet, company);
  ok('live update sends balance + QR via PATCH', calls.length === 1 && calls[0].method === 'PATCH' && calls[0].data.textModulesData[0].body === 'SAR 75.00' && calls[0].data.barcode.value === scanCode(wallet.id, wallet.qrVersion));
  http.request = (async () => { throw { response: { status: 404 } }; }) as any;
  let threw = false; try { await googlePatch(wallet, company); } catch { threw = true; }
  ok('live update ignores "not saved yet" (404)', !threw);
  http.request = (async () => { throw { response: { status: 403 } }; }) as any;
  threw = false; try { await googlePatch(wallet, company); } catch { threw = true; }
  ok('live update reports real errors (403)', threw);
  ok('stopped pass shows inactive', dynamicFields({ ...wallet, status: 'SUSPENDED' }, 'C').state === 'INACTIVE');
  ok('expired pass shows expired', dynamicFields({ ...wallet, expiresAt: new Date(Date.now() - 1000) }, 'C').state === 'EXPIRED');
  ok('replaced QR is what the wallet receives', objectBody({ ...wallet, passToken: t2, qrVersion: 2 }, 'C').barcode.value === scanCode(wallet.id, 2));
  void saveJwt;

  // ---- email ----
  ok('email configured flag', emailConfigured());
  const msg = buildPassEmail({ to: 'guest@example.com', org: 'Grand <b>Palace</b>', guest: '<script>alert(1)</script> Ali', company: 'ACME & Sons', balance: '75.00', expiresAt: new Date(Date.now() + 864e5), cardUrl: 'https://x.test/pass/abc', walletUrl: 'https://x.test/api/passes/abc/google', qr: Buffer.from('png') });
  ok('email: user text is escaped (no HTML injection)', !msg.html.includes('<script>') && msg.html.includes('&lt;script&gt;') && !msg.html.includes('<b>Palace'));
  ok('email: has both languages, link, wallet button, inline QR', msg.html.includes('مرحباً') && msg.html.includes('https://x.test/pass/abc') && msg.html.includes('Add to Google Wallet') && msg.html.includes('cid:qr@kqcs'));
  const sent = await nodemailer.createTransport({ jsonTransport: true }).sendMail(msg);
  const mime = JSON.parse((sent as any).message);
  ok('email: QR attached twice (inline + downloadable)', mime.attachments.length === 2 && mime.to[0].address === 'guest@example.com');

  // ---- who can open what ----
  const call = (path: string, cookie?: string) => middleware(new NextRequest(`https://x.test${path}`, { headers: cookie ? { cookie: `staff=${cookie}` } : {} }));
  const open = (r: Response) => r.headers.get('x-middleware-next') === '1';
  ok('guest QR image is public', open(await call('/api/passes/abc/qr')));
  ok('guest wallet button is public', open(await call('/api/passes/abc/google')));
  ok('guest refresh is public', open(await call('/api/passes/abc/state')));
  ok('reception list needs sign-in', (await call('/api/passes/list')).status === 401);
  ok('send API needs sign-in', (await call('/api/passes/send')).status === 401);
  ok('hotel page redirects to login', (await call('/reception')).headers.get('location')?.includes('/login') === true);
  const staff = await signStaffSession('u1', 'STAFF'), acct = await signStaffSession('u2', 'ACCOUNTANT'), admin = await signStaffSession('u3', 'ADMIN');
  ok('reception can open /reception', open(await call('/reception', staff)));
  ok('reception cannot open /accounts', !open(await call('/accounts', staff)));
  ok('reception cannot read balances', (await call('/api/accounts', staff)).status === 403);
  ok('reception cannot open /api/admin', (await call('/api/admin/staff', staff)).status === 403);
  ok('accountant can open accounts', open(await call('/accounts', acct)));
  ok('accountant cannot open /reception', !open(await call('/reception', acct)));
  ok('admin can open everything', open(await call('/api/admin/staff', admin)) && open(await call('/accounts', admin)) && open(await call('/reception', admin)));

  // ---- display picture + branding ----
  const { packMono, qrLayout } = await import('../src/lib/cardframe');
  const px = new Uint8Array(240 * 320 * 4).fill(255); const dot = (x: number, y: number) => { const i = (y * 240 + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0; };
  dot(0, 0); dot(9, 1); dot(239, 319);
  const mono = packMono(px);
  ok('display picture: 240x320 upright = 9,600 bytes, leftmost pixel = highest bit', mono.length === 9600 && mono[0] === 0x80 && mono[31] === 0x40 && mono[9599] === 0x01 && mono[1] === 0);
  ok('QR is drawn with whole-pixel modules (4px for a typical card link)', qrLayout(53).scale === 4 && qrLayout(49).scale === 4 && qrLayout(57).scale === 3);
  ok('QR too big for the display is refused', (() => { try { qrLayout(121); return false; } catch { return true; } })());
  const { orgName, APP_NAME } = await import('../src/lib/brand');
  process.env.ORG_NAME = 'Something else';
  ok('the app is always named KQCs', orgName() === 'KQCs' && APP_NAME === 'KQCs');
  delete process.env.ORG_NAME;

  // ---- the site address (nothing is stored in the database; it is built from the setting) ----
  const { appUrl } = await import('../src/lib/brand');
  const keep = process.env.APP_URL;
  process.env.APP_URL = 'https://kqcs.example.com/';
  ok('address: trailing slash removed', appUrl() === 'https://kqcs.example.com');
  process.env.APP_URL = 'kqcs.example.com';
  ok('address: missing https:// added', appUrl() === 'https://kqcs.example.com');
  delete process.env.APP_URL; process.env.VERCEL_PROJECT_PRODUCTION_URL = 'kqcs.vercel.app';
  ok("address: falls back to Vercel's production domain when APP_URL is empty", appUrl() === 'https://kqcs.vercel.app');
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  ok('address: empty when nothing is set', appUrl() === '');
  process.env.APP_URL = keep;

  console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})();
