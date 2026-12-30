import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { currentDevice, deviceCards } from '@/lib/customer-device';
import { fmt } from '@/lib/money';
import PayClient from './PayClient';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pay · KQCs', robots: { index: false, follow: false } };

export default async function PayPage(props: { params: Promise<{ code: string }> }) {
  const params = await props.params;
  const r = await prisma.paymentRequest.findUnique({ where: { code: params.code }, include: { restaurant: { select: { name: true } } } });
  if (!r) notFound();
  const dev = await currentDevice();
  const paid = r.status === 'PAID';
  const state = paid ? (dev && r.deviceId === dev.id ? 'MINE' : 'PAID') : r.status !== 'PENDING' || r.expiresAt.getTime() <= Date.now() ? 'CLOSED' : 'OPEN';
  return <PayClient code={params.code} amount={fmt(r.amount)} merchant={r.restaurant.name} state={state} paidAt={state === 'MINE' && r.paidAt ? r.paidAt.toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }) : ''} cards={dev && state === 'OPEN' ? await deviceCards(dev.id) : []} />;
}
