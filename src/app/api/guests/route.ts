import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { guestReport } from '@/lib/guest-report';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
import { publicError } from '@/lib/errors';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const id = u.get('id');

  if (!id) { // search list, also used by the suggestions on the reception form
    const q = (u.get('q') ?? '').trim();
    const like = `%${q}%`;
    const rows = await prisma.$queryRaw`
      SELECT g.id_no AS "idNo", g.name, g.phone, g.email, g.note,
        count(w.id)::int AS cards, g.company_id AS "companyId", own.name AS company, max(w.created_at) AS "lastAt"
      FROM guests g LEFT JOIN guest_wallets w ON w.room_or_ref = g.id_no
      LEFT JOIN companies own ON own.id = g.company_id
      WHERE g.name ILIKE ${like} OR g.id_no ILIKE ${like} OR coalesce(g.phone,'') ILIKE ${like}
        OR EXISTS (SELECT 1 FROM guest_wallets x JOIN companies y ON y.id = x.company_id WHERE x.room_or_ref = g.id_no AND y.name ILIKE ${like})
        OR own.name ILIKE ${like}
      GROUP BY g.id_no, own.name ORDER BY (g.id_no = ${q}) DESC, max(w.created_at) DESC NULLS LAST LIMIT 50`;
    return NextResponse.json(rows);
  }

  return NextResponse.json(await guestReport(id, u.get('from'), u.get('to')));
}

/** Add a guest, or edit one (oldId set). Changing the ID moves the guest's cards with it. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const text = (v: unknown) => String(v ?? '').trim();
    const idNo = text(b.idNo), name = text(b.name), oldId = text(b.oldId);
    if (!idNo || !name) throw new Error('Name and ID are required');
    if (oldId && oldId !== idNo && g.s.role !== 'ADMIN') throw new Error('Only an administrator can change a guest ID');
    const phone = text(b.phone) ? normalizePhone(b.phone) : null;
    if (text(b.phone) && !phone) throw new Error('That WhatsApp number does not look valid');
    const email = cleanEmail(b.email) || null;
    if (email && !isEmail(email)) throw new Error('That email address does not look valid');
    // Left out of the request means "keep it"; an empty value clears it.
    const companyId = b.companyId === undefined ? undefined : text(b.companyId) || null;
    const data = { idNo, name, phone, email, note: text(b.note) || null, companyId };
    if (idNo !== oldId && await prisma.guest.findUnique({ where: { idNo } })) throw new Error('Another guest already has this ID');
    if (oldId) await prisma.$transaction([
      prisma.guest.update({ where: { idNo: oldId }, data }),
      prisma.guestWallet.updateMany({ where: { roomOrRef: oldId }, data: { roomOrRef: idNo } })
    ]);
    else await prisma.guest.create({ data });
    await audit(g.s, oldId ? 'guest.update' : 'guest.create', `${name} (${idNo})`, oldId && oldId !== idNo ? { oldId } : undefined);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}

/** Only a guest who never received a card can be deleted, so history is never lost. */
export async function DELETE(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const idNo = new URL(req.url).searchParams.get('id') ?? '';
  if (await prisma.guestWallet.count({ where: { roomOrRef: idNo } })) return NextResponse.json({ error: 'This guest has cards and cannot be deleted' }, { status: 400 });
  const r = await prisma.guest.deleteMany({ where: { idNo } });
  if (!r.count) return NextResponse.json({ error: 'Guest not found' }, { status: 404 });
  await audit(g.s, 'guest.delete', idNo);
  return NextResponse.json({ ok: true });
}
