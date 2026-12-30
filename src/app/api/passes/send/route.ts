import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
import { buildPassEmail, emailConfigured, sendMail } from '@/lib/mailer';
import { fmt } from '@/lib/money';
import { appUrl, orgName } from '@/lib/brand';
import { scanCode } from '@/lib/scancode';
import { publicError } from '@/lib/errors';
import { cardLabel } from '@/lib/card-no';
export const runtime = 'nodejs';

/**
 * channel "email": sends the QR image + link by email (needs SMTP settings).
 * channel "whatsapp": WhatsApp itself is opened by the browser (wa.me); this call only records it in the audit log.
 */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const w = await prisma.guestWallet.findUnique({ where: { id: String(b.id) }, include: { company: true } });
    if (!w) throw new Error('Coupon not found');
    const label = `${w.guestName} · ${cardLabel(w.cardNo)} (${w.roomOrRef})`;

    if (b.channel === 'whatsapp') {
      const phone = normalizePhone(b.to);
      await audit(g.s, 'pass.send_whatsapp', label, { to: phone ?? 'chosen in WhatsApp' });
      return NextResponse.json({ ok: true });
    }
    if (b.channel === 'email_app') { // opened in the staff member's own mail app; only recorded here
      await audit(g.s, 'pass.send_email_app', label, { to: cleanEmail(b.to) });
      return NextResponse.json({ ok: true });
    }
    if (b.channel !== 'email') throw new Error('Unknown channel');

    if (!emailConfigured()) return NextResponse.json({ error: 'Email is not set up yet. Add the SMTP settings in Vercel (see the README).' }, { status: 503 });
    const to = cleanEmail(b.to);
    if (!isEmail(to)) throw new Error('That email address does not look valid');
    const base = appUrl();
    const qr = await QRCode.toBuffer(scanCode(w.id, w.qrVersion), { width: 600, margin: 2, errorCorrectionLevel: 'M', type: 'png' });
    const msg = buildPassEmail({
      to, org: orgName(), cardNo: cardLabel(w.cardNo), guest: w.guestName, company: w.company.name, balance: fmt(w.currentBalance), expiresAt: w.expiresAt,
      cardUrl: `${base}/pass/${w.passToken}`, qr
    });
    try { await sendMail(msg); } catch (e: any) {
      console.error('email failed', e);
      return NextResponse.json({ error: `The email could not be sent (${e?.code ?? e?.message ?? 'mail server error'}). Check the SMTP settings.` }, { status: 502 });
    }
    await audit(g.s, 'pass.send_email', label, { to });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
