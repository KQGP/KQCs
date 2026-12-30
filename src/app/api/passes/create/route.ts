import { NextResponse } from 'next/server';
import { createPass } from '@/lib/ledger';
import { audit, guard } from '@/lib/auth';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
import { appUrl } from '@/lib/brand';
import { publicError } from '@/lib/errors';
import { cardLabel } from '@/lib/card-no';

export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    if (!b.companyId || !String(b.guestName ?? '').trim() || !String(b.roomOrRef ?? '').trim()) throw new Error('Company, guest name and ID are required');
    let expiresAt: Date;
    if (b.expiresAt) expiresAt = new Date(b.expiresAt);
    else {
      const days = Number(b.days);
      if (!(days >= 1 && days <= 365)) throw new Error('Days must be between 1 and 365');
      expiresAt = new Date(Date.now() + days * 86400_000);
    }
    if (isNaN(expiresAt.getTime())) throw new Error('Invalid expiry');
    const phone = String(b.phone ?? '').trim() ? normalizePhone(b.phone) : null;
    if (String(b.phone ?? '').trim() && !phone) throw new Error('That WhatsApp number does not look valid');
    const email = cleanEmail(b.email) || null;
    if (email && !isEmail(email)) throw new Error('That email address does not look valid');
    const w = await createPass({ companyId: String(b.companyId), guestName: String(b.guestName).trim(), roomOrRef: String(b.roomOrRef).trim(), amount: String(b.amount), expiresAt, actor: g.s.name, phone, email, note: String(b.note ?? '').trim().slice(0, 500) || null });
    await audit(g.s, 'pass.issue', `${w.guestName} · ${cardLabel(w.cardNo)} (${w.roomOrRef})`, { amount: String(b.amount), expiresAt: w.expiresAt.toISOString() });
    return NextResponse.json({ id: w.id, cardNo: w.cardNo, token: w.passToken, url: `${appUrl()}/pass/${w.passToken}`, phone: w.phone, email: w.email, balance: w.currentBalance.toFixed(2), expiresAt: w.expiresAt });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
