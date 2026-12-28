import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { audit, guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
import { cleanEmail, isEmail, normalizePhone } from '@/lib/contact';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF', 'ACCOUNTANT']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const id = u.get('id');

  if (!id) { // search list, also used by the suggestions on the reception form
    const q = (u.get('q') ?? '').trim();
    const like = `%${q}%`;
    const rows = await prisma.$queryRaw`
      SELECT g.id_no AS "idNo", g.name, g.phone, g.email, g.note,
        count(w.id)::int AS cards, max(w.created_at) AS "lastAt"
      FROM guests g LEFT JOIN guest_wallets w ON w.room_or_ref = g.id_no
      WHERE g.name ILIKE ${like} OR g.id_no ILIKE ${like} OR coalesce(g.phone,'') ILIKE ${like}
      GROUP BY g.id_no ORDER BY (g.id_no = ${q}) DESC, max(w.created_at) DESC NULLS LAST LIMIT 50`;
    return NextResponse.json(rows);
  }

  const { start, end } = parseRange(u.get('from'), u.get('to'));
  const wallets = await prisma.guestWallet.findMany({
    where: { roomOrRef: id }, orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, initialBalance: true, currentBalance: true, status: true, note: true,
      company: { select: { name: true } },
      transactions: { where: { status: 'APPROVED', createdAt: { gte: start, lte: end } }, select: { type: true, amount: true, idempotencyKey: true, reversedBy: { select: { id: true } } } } }
  });
  const inRange = wallets.filter((w) => w.createdAt >= start && w.createdAt <= end);
  let issued = 0, topups = 0, spent = 0, voided = 0;
  for (const w of wallets) for (const t of w.transactions) {
    const h = Math.round(Number(t.amount) * 100); // whole halalas, so sums stay exact
    if (t.type === 'ISSUANCE') { if (t.idempotencyKey.startsWith('issue:')) issued += h; else topups += h; }
    else if (t.type === 'REDEMPTION' && !t.reversedBy) spent += h;
    else if (t.type === 'EXPIRY_VOID') voided += h;
  }
  const balance = wallets.reduce((s, w) => s + (w.status === 'ACTIVE' ? Math.round(Number(w.currentBalance) * 100) : 0), 0);
  return NextResponse.json({
    totals: { cards: inRange.length, issued: issued / 100, topups: topups / 100, spent: spent / 100, voided: voided / 100, balance: balance / 100 },
    cards: inRange.map((w) => ({ id: w.id, at: w.createdAt, company: w.company.name, initial: w.initialBalance.toFixed(2), balance: w.currentBalance.toFixed(2), status: w.status, note: w.note }))
  });
}

/** Add a guest, or edit one (oldId set). Changing the ID moves the guest's cards with it. */
export async function POST(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const b = await req.json();
    const text = (v: unknown) => String(v ?? '').trim();
    const idNo = text(b.idNo), name = text(b.name), oldId = text(b.oldId);
    if (!idNo || !name) throw new Error('Name and ID are required');
    const phone = text(b.phone) ? normalizePhone(b.phone) : null;
    if (text(b.phone) && !phone) throw new Error('That WhatsApp number does not look valid');
    const email = cleanEmail(b.email) || null;
    if (email && !isEmail(email)) throw new Error('That email address does not look valid');
    const data = { idNo, name, phone, email, note: text(b.note) || null };
    if (idNo !== oldId && await prisma.guest.findUnique({ where: { idNo } })) throw new Error('Another guest already has this ID');
    if (oldId) await prisma.$transaction([
      prisma.guest.update({ where: { idNo: oldId }, data }),
      prisma.guestWallet.updateMany({ where: { roomOrRef: oldId }, data: { roomOrRef: idNo } })
    ]);
    else await prisma.guest.create({ data });
    await audit(g.s, oldId ? 'guest.update' : 'guest.create', `${name} (${idNo})`, oldId && oldId !== idNo ? { oldId } : undefined);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Failed' }, { status: 400 });
  }
}
