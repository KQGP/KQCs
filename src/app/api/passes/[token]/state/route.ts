import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

// Public: the guest card page refreshes balance and recent purchases from here.
export async function GET(_: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const w = await prisma.guestWallet.findUnique({
    where: { passToken: params.token },
    select: {
      currentBalance: true, status: true, stopReason: true, expiresAt: true,
      qrVersion: true, devices: { select: { qrVersion: true } },
      transactions: {
        where: { status: 'APPROVED', type: 'REDEMPTION' },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true, createdAt: true, amount: true,
          restaurant: { select: { name: true } },
          reversedBy: { select: { id: true } }
        }
      }
    }
  });
  if (!w) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const expired = w.status === 'ACTIVE' && w.expiresAt.getTime() <= Date.now();
  return NextResponse.json({
    balance: fmt(w.currentBalance), status: expired ? 'EXPIRED' : w.status, stopReason: w.stopReason, expiresAt: w.expiresAt,
    phones: w.devices.filter((d) => d.qrVersion === w.qrVersion).length,
    history: w.transactions.map((x) => ({ id: x.id, at: x.createdAt, amount: fmt(x.amount), restaurant: x.restaurant?.name ?? '', cancelled: !!x.reversedBy }))
  }, { headers: { 'Cache-Control': 'no-store' } });
}
