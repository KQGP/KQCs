import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { fmt } from '@/lib/money';
import { orgIssuer } from '@/lib/brand';
export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: { id: string } }) {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  try {
    const s = await prisma.settlement.findUnique({
      where: { id: params.id },
      select: {
        number: true, createdAt: true, amount: true, note: true, createdBy: true,
        restaurant: { select: { name: true, code: true } }
      }
    });
    if (!s) return NextResponse.json({ error: 'not found' }, { status: 404 });
    return NextResponse.json({
      issuer: orgIssuer(),
      number: s.number, at: s.createdAt, amount: fmt(s.amount), note: s.note, by: s.createdBy, restaurant: { name: s.restaurant.name, code: s.restaurant.code }
    });
  } catch { return NextResponse.json({ error: 'not found' }, { status: 404 }); }
}
