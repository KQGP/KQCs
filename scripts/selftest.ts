// Run with: npm run selftest   (no database needed)
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { NextRequest } from 'next/server';

process.env.JWT_SECRET = 'selftest-secret';
process.env.APP_URL = 'https://your-kqcs-name.example.com';
process.env.ORG_NAME = 'Grand Palace Hotel & Suites';
process.env.SMTP_HOST = 'smtp.example.com';
process.env.SMTP_FROM = 'Hotel <no-reply@example.com>';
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

  // ---- card code and card number ----
  const { scanCode, readScanCode } = await import('../src/lib/scancode');
  const { cardLabel, parseCardNo } = await import('../src/lib/card-no');
  const id = '11111111-2222-3333-4444-555555555555', code = scanCode(id, 1), read = readScanCode(code);
  ok('card QR is a short code, not a link', code.length === 38 && !code.includes('/'));
  ok('card code names its card and dies when the QR is replaced', read?.walletId === id && read!.matches(1) && !read!.matches(2));
  ok('tampered or foreign codes are refused', !readScanCode(code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'))?.matches(1) && readScanCode('KQ.abc') === null);
  ok('card number label and search', cardLabel(42) === 'C-00042' && parseCardNo('c-00042') === 42 && parseCardNo('42') === 42 && parseCardNo('0501234567') === null && parseCardNo('Ali') === null);

  // ---- email ----
  ok('email configured flag', emailConfigured());
  const msg = buildPassEmail({ to: 'guest@example.com', org: 'Grand <b>Palace</b>', guest: '<script>alert(1)</script> Ali', company: 'ACME & Sons', balance: '75.00', expiresAt: new Date(Date.now() + 864e5), cardUrl: 'https://x.test/pass/abc', qr: Buffer.from('png') });
  ok('email: user text is escaped (no HTML injection)', !msg.html.includes('<script>') && msg.html.includes('&lt;script&gt;') && !msg.html.includes('<b>Palace'));
  ok('email: has both languages, link, inline QR', msg.html.includes('مرحباً') && msg.html.includes('https://x.test/pass/abc') && msg.html.includes('cid:qr@kqcs'));
  const sent = await nodemailer.createTransport({ jsonTransport: true }).sendMail(msg);
  const mime = JSON.parse((sent as any).message);
  ok('email: QR attached twice (inline + downloadable)', mime.attachments.length === 2 && mime.to[0].address === 'guest@example.com');

  // ---- who can open what ----
  const call = (path: string, cookie?: string) => middleware(new NextRequest(`https://x.test${path}`, { headers: cookie ? { cookie: `staff=${cookie}` } : {} }));
  const open = (r: Response) => r.headers.get('x-middleware-next') === '1';
  ok('guest QR image is public', open(await call('/api/passes/abc/qr')));
  ok('guest refresh is public', open(await call('/api/passes/abc/state')));
  ok('reception list needs sign-in', (await call('/api/passes/list')).status === 401);
  ok('send API needs sign-in', (await call('/api/passes/send')).status === 401);
  ok('hotel page redirects to login', (await call('/reception')).headers.get('location')?.includes('/login') === true);
  const staff = await signStaffSession('u1', 'STAFF'), acct = await signStaffSession('u2', 'ACCOUNTANT'), admin = await signStaffSession('u3', 'ADMIN');
  ok('reception can open /reception', open(await call('/reception', staff)));
  ok('reception cannot open /erp', !open(await call('/erp', staff)));
  ok('reception cannot open /api/admin', (await call('/api/admin/staff', staff)).status === 403);
  ok('accountant can open the ledger', open(await call('/erp/ledger', acct)));
  ok('accountant cannot open /reception', !open(await call('/reception', acct)));
  ok('admin can open everything', open(await call('/api/admin/staff', admin)) && open(await call('/erp/invoices', admin)) && open(await call('/reception', admin)));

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
