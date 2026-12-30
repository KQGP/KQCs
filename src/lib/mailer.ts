import nodemailer from 'nodemailer';

export const emailConfigured = () => !!(process.env.SMTP_HOST && process.env.SMTP_FROM);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const fmtDate = (d: Date, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(d);

export type PassEmail = { to: string; org: string; guest: string; cardNo?: string; company: string; balance: string; expiresAt: Date; cardUrl: string; qr: Buffer };

/** Bilingual (English + Arabic) email with the QR inline and attached. */
export function buildPassEmail(p: PassEmail) {
  const en = fmtDate(p.expiresAt, 'en-GB'), ar = fmtDate(p.expiresAt, 'ar-SA-u-ca-gregory');
  const btn = (href: string, label: string, bg: string, fg = '#ffffff') => `<a href="${esc(href)}" style="display:inline-block;margin:4px;padding:12px 20px;border-radius:10px;background:${bg};color:${fg};font-weight:700;font-size:14px;text-decoration:none;border:1px solid #0f1e1c22">${label}</a>`;
  const html = `<!doctype html><html><body style="margin:0;padding:16px;background:#f5f6f3;font-family:Arial,Helvetica,sans-serif;color:#0f1e1c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="460" cellpadding="0" cellspacing="0" style="max-width:460px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#0b5d4b;color:#ffffff;padding:20px 24px"><div style="font-size:13px;opacity:.8">${esc(p.company)}</div><div style="font-size:20px;font-weight:700">${esc(p.org)}</div></td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 4px;font-size:16px">Hello <b>${esc(p.guest)}</b>, your coupon is ready.</p>
${p.cardNo ? `<p style="margin:0 0 4px;font-size:13px">Card number · رقم القسيمة: <b dir="ltr">${esc(p.cardNo)}</b></p>` : ''}
<p dir="rtl" style="margin:0 0 16px;font-size:16px">مرحباً <b>${esc(p.guest)}</b>، قسيمتك جاهزة.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f3;border-radius:12px"><tr><td style="padding:14px 16px">
<div style="font-size:12px;color:#0f1e1c99">BALANCE · الرصيد</div><div style="font-size:30px;font-weight:700">${esc(p.balance)} SAR</div>
<div style="font-size:13px;margin-top:6px">Valid until: ${esc(en)}</div><div dir="rtl" style="font-size:13px">صالحة حتى: ${esc(ar)}</div></td></tr></table>
<div style="text-align:center;margin:20px 0 8px"><img src="cid:qr@kqcs" width="240" height="240" alt="QR code" style="border:1px solid #0f1e1c22;border-radius:12px"></div>
<p style="text-align:center;margin:0 0 16px;font-size:13px">Show this QR code to the cashier.<br><span dir="rtl">أظهر هذا الرمز للكاشير.</span></p>
<div style="text-align:center">${btn(p.cardUrl, 'Open my coupon · افتح قسيمتي', '#0b5d4b')}</div>
<p style="margin:16px 0 0;font-size:11px;color:#0f1e1c99;word-break:break-all">${esc(p.cardUrl)}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${p.org}\n\nHello ${p.guest}, your coupon is ready.\nمرحباً ${p.guest}، قسيمتك جاهزة.\n\n${p.cardNo ? `Card / القسيمة: ${p.cardNo}\n` : ''}Balance / الرصيد: ${p.balance} SAR\nValid until / صالحة حتى: ${en}\n\nShow the attached QR code to the cashier.\n${p.cardUrl}\n`;
  return {
    from: process.env.SMTP_FROM!, to: p.to, subject: `${p.org} · Your card / بطاقتك`, text, html,
    attachments: [
      { filename: 'qr-inline.png', content: p.qr, cid: 'qr@kqcs', contentType: 'image/png', contentDisposition: 'inline' as const },
      { filename: 'kqcs-coupon-qr.png', content: p.qr, contentType: 'image/png' }
    ]
  };
}

export async function sendMail(msg: ReturnType<typeof buildPassEmail>) {
  const port = Number(process.env.SMTP_PORT ?? 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port, secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined
  });
  await transport.sendMail(msg);
}
