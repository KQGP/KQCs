import { NextResponse } from 'next/server';
import { audit, guard } from '@/lib/auth';
import { orgName } from '@/lib/brand';
import { cleanEmail, isEmail } from '@/lib/contact';
import { guestReport } from '@/lib/guest-report';
import { emailConfigured, sendMail } from '@/lib/mailer';
import { publicError } from '@/lib/errors';
export const runtime = 'nodejs';

const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Emails a guest's history. The content is built here from the database, never taken from the browser. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    if (!emailConfigured()) throw new Error('Email is not set up yet. Add the SMTP settings (see the README).');
    const to = cleanEmail(b.to);
    if (!isEmail(to)) throw new Error('That email address does not look valid');
    const r = await guestReport(String(b.id), String(b.from), String(b.to_date));
    const ops = r.ops.filter((o) => b.scope === 'all' || o.source === b.scope);
    const rows = ops.map((o) => [o.at.toLocaleString('en-GB', { timeZone: 'Asia/Riyadh' }), o.action, o.card, o.amount ?? '', o.by, o.note]);
    const title = `${orgName()} · ${r.name} · ${r.from} → ${r.to}`;
    const html = `<h3>${esc(title)}</h3><table border="1" cellpadding="6" style="border-collapse:collapse;font:13px Arial">${rows.map((x) => `<tr>${x.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
    await sendMail({ from: process.env.SMTP_FROM!, to, subject: title, text: [title, ...rows.map((x) => x.join(' | '))].join('\n'), html, attachments: [] });
    await audit(g.s, 'guest.send_email', `${r.name} (${String(b.id)})`, { to });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
