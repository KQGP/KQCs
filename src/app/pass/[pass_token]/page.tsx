import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { verifyPassToken } from '@/lib/tokens';
import { googleConfigured } from '@/lib/google';
import PassCard from './PassCard';
import { orgName } from '@/lib/brand';
export const dynamic = 'force-dynamic';

// The preview WhatsApp (and other apps) show under the link: title + the QR picture.
export async function generateMetadata({ params }: { params: { pass_token: string } }): Promise<Metadata> {
  const hotel = orgName();
  const w = await prisma.guestWallet.findUnique({ where: { passToken: params.pass_token }, select: { guestName: true } });
  if (!w) return { title: hotel, robots: { index: false, follow: false } };
  const base = process.env.APP_URL ?? '';
  const title = `${hotel} · ${w.guestName}`.slice(0, 60);
  const description = 'Prepaid card · بطاقة رصيد. Show this QR code to the cashier.';
  const image = { url: `${base}/api/passes/${params.pass_token}/qr`, width: 600, height: 600, alt: 'QR code' };
  return {
    title, description, robots: { index: false, follow: false },
    openGraph: { title, description, url: `${base}/pass/${params.pass_token}`, type: 'website', images: [image] },
    twitter: { card: 'summary', title, description, images: [image.url] }
  };
}

export default async function PassPage({ params }: { params: { pass_token: string } }) {
  const parsed = await verifyPassToken(params.pass_token);
  if (!parsed) notFound();
  const w = await prisma.guestWallet.findUnique({ where: { passToken: params.pass_token }, include: { company: true } });
  if (!w) notFound(); // also the case for a QR that reception replaced
  return <PassCard token={w.passToken} org={orgName()} guest={w.guestName} company={w.company.name} room={w.roomOrRef} walletEnabled={googleConfigured()}
    initial={{ balance: w.currentBalance.toFixed(2), status: w.status === 'ACTIVE' && w.expiresAt.getTime() <= Date.now() ? 'EXPIRED' : w.status, stopReason: w.stopReason, expiresAt: w.expiresAt.toISOString(), history: [] }} />;
}
