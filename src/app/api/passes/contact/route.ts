import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
import { publicError } from '@/lib/errors';

/** Save (or clear) a guest's WhatsApp number and/or email. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const data: { phone?: string | null; email?: string | null } = {};
    if (b.phone !== undefined) {
      if (!String(b.phone).trim()) data.phone = null;
      else { const p = normalizePhone(b.phone); if (!p) throw new Error('That WhatsApp number does not look valid'); data.phone = p; }
    }
    if (b.email !== undefined) {
      const e = cleanEmail(b.email);
      if (!e) data.email = null; else if (!isEmail(e)) throw new Error('That email address does not look valid'); else data.email = e;
    }
    const w = await prisma.guestWallet.update({ where: { id: String(b.id) }, data });
    await audit(g.s, 'pass.contact_update', `${w.guestName} (${w.roomOrRef})`);
    return NextResponse.json({ phone: w.phone, email: w.email });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
