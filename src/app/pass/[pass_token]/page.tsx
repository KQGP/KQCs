import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { verifyPassToken } from '@/lib/tokens';
import { fmt } from '@/lib/money';
import PassCard from './PassCard';
import { scanCode } from '@/lib/scancode';
import { appUrl, orgName } from '@/lib/brand';
import { cardLabel } from '@/lib/card-no';
export const dynamic = 'force-dynamic';

// Shared per-request lookup so generateMetadata and PassPage hit the database only once.
const loadPass = cache(async (token: string) =>
  prisma.guestWallet.findUnique({
    where: { passToken: token },
    select: {
      id: true,
      cardNo: true,
      qrVersion: true,
      passToken: true,
      guestName: true,
      roomOrRef: true,
      currentBalance: true,
      status: true,
      stopReason: true,
      expiresAt: true,
      company: { select: { name: true } },
      transactions: {
        where: { status: 'APPROVED', type: 'REDEMPTION' },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          createdAt: true,
          amount: true,
          restaurant: { select: { name: true } },
          reversedBy: { select: { id: true } }
        }
      }
    }
  })
);

// The preview WhatsApp (and other apps) show under the link: title + the QR picture.
export async function generateMetadata(props: { params: Promise<{ pass_token: string }> }): Promise<Metadata> {
  const params = await props.params;
  const hotel = orgName();
  const w = await loadPass(params.pass_token);
  if (!w) return { title: hotel, robots: { index: false, follow: false } };
  const base = appUrl();
  const title = `${hotel} · ${w.guestName}`.slice(0, 60);
  const description = 'Prepaid coupon · قسيمة رصيد. Show this QR code to the cashier.';
  const image = { url: `${base}/api/passes/${params.pass_token}/qr`, width: 600, height: 600, alt: 'QR code' };
  return {
    title, description, robots: { index: false, follow: false },
    openGraph: { title, description, url: `${base}/pass/${params.pass_token}`, type: 'website', images: [image] },
    twitter: { card: 'summary', title, description, images: [image.url] }
  };
}

export default async function PassPage(props: { params: Promise<{ pass_token: string }> }) {
  const params = await props.params;
  const parsed = await verifyPassToken(params.pass_token);
  if (!parsed) notFound();
  const w = await loadPass(params.pass_token);
  if (!w) notFound(); // also the case for a QR that reception replaced
  const base = appUrl();
  const qrValue = scanCode(w.id, w.qrVersion);
  return (
    <PassCard
      token={w.passToken}
      cardNo={cardLabel(w.cardNo)}
      qrValue={qrValue}
      org={orgName()}
      guest={w.guestName}
      company={w.company.name}
      room={w.roomOrRef}
      initial={{
        balance: fmt(w.currentBalance),
        status: w.status === 'ACTIVE' && w.expiresAt.getTime() <= Date.now() ? 'EXPIRED' : w.status,
        stopReason: w.stopReason,
        expiresAt: w.expiresAt.toISOString(),
        history: w.transactions.map((x) => ({
          id: x.id,
          at: x.createdAt.toISOString(),
          amount: fmt(x.amount),
          restaurant: x.restaurant?.name ?? '',
          cancelled: !!x.reversedBy
        }))
      }}
    />
  );
}
