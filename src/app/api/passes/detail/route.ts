import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
import { guard } from '@/lib/auth';
import { appUrl } from '@/lib/brand';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN', 'STAFF']); if (g.res) return g.res;
  try {
    const id = new URL(req.url).searchParams.get('id') ?? '';
    const w = await prisma.guestWallet.findUnique({
      where: { id },
      select: {
        id: true, cardNo: true, passToken: true, guestName: true, roomOrRef: true, currentBalance: true, initialBalance: true,
        status: true, stopReason: true, phone: true, email: true, note: true, expiresAt: true,
        company: { select: { name: true } },
        qrVersion: true,
        devices: { select: { qrVersion: true } },
        transactions: {
          orderBy: { createdAt: 'desc' },
          take: 200,
          select: {
            id: true, createdAt: true, type: true, amount: true, status: true, declineReason: true, actor: true,
            restaurant: { select: { name: true } },
            reversedBy: { select: { createdAt: true, actor: true, declineReason: true } }
          }
        }
      }
    });
    if (!w) return NextResponse.json({ error: 'not found' }, { status: 404 });
    return NextResponse.json({
      url: `${appUrl()}/pass/${w.passToken}`,
      wallet: { id: w.id, cardNo: w.cardNo, token: w.passToken, guestName: w.guestName, roomOrRef: w.roomOrRef, note: w.note, company: w.company.name, balance: fmt(w.currentBalance), initial: fmt(w.initialBalance), status: w.status === 'ACTIVE' && w.expiresAt.getTime() <= Date.now() ? 'EXPIRED' : w.status, stopReason: w.stopReason, phone: w.phone, email: w.email, expiresAt: w.expiresAt, phones: w.devices.filter((d) => d.qrVersion === w.qrVersion).length },
      // A cancelled charge stays ONE record (the reversal entry is attached to it, not listed separately).
      transactions: w.transactions.filter((x) => x.type !== 'REVERSAL').map((x) => ({
        id: x.id, at: x.createdAt, type: x.type, amount: fmt(x.amount), status: x.status, restaurant: x.restaurant?.name ?? null, reason: x.declineReason, actor: x.actor,
        cancelled: x.reversedBy ? { at: x.reversedBy.createdAt, by: x.reversedBy.actor, creditReturned: !x.reversedBy.declineReason } : null
      }))
    });
  } catch { return NextResponse.json({ error: 'not found' }, { status: 404 }); }
}
