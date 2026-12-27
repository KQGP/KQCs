import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { terminalGuard } from '@/lib/auth';
import { fmt } from '@/lib/money';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET = poll. DELETE = cashier cancels. Both answer with the final truth, even if the customer paid meanwhile. */
async function handle(req: Request, id: string, cancel: boolean) {
  const g = await terminalGuard(req); if (g.res) return g.res;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const mine = { id, restaurantId: g.r.id };
  // This update waits for a payment that holds the row, then applies only if it is still unpaid.
  await prisma.paymentRequest.updateMany({ where: { ...mine, status: 'PENDING', ...(cancel ? {} : { expiresAt: { lte: new Date() } }) }, data: { status: 'CANCELLED' } });
  const r = await prisma.paymentRequest.findFirst({ where: mine });
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const t = r.txId ? await prisma.transaction.findUnique({ where: { id: r.txId }, include: { wallet: { select: { guestName: true } } } }) : null;
  return NextResponse.json({ status: r.status, amount: fmt(r.amount), txId: t?.id ?? '', guest: t?.wallet.guestName ?? '' });
}

export const GET = async (req: Request, props: { params: Promise<{ id: string }> }) => handle(req, (await props.params).id, false);
export const DELETE = async (req: Request, props: { params: Promise<{ id: string }> }) => handle(req, (await props.params).id, true);
