import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { googleConfigured, googleSaveUrl } from '@/lib/google';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The "Add to Google Wallet" button points here; we redirect to the signed Google link.
export async function GET(_: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  if (!googleConfigured()) return NextResponse.json({ error: 'Google Wallet is not set up yet.' }, { status: 503 });
  const w = await prisma.guestWallet.findUnique({ where: { passToken: params.token }, include: { company: true } });
  if (!w) return NextResponse.json({ error: 'This card was not found. Ask reception for a new link.' }, { status: 404 });
  try {
    const url = await googleSaveUrl(w, w.company.name);
    // From now on every balance change is pushed to this guest's Google Wallet pass.
    await prisma.guestWallet.update({ where: { id: w.id }, data: { walletAddedAt: new Date() } });
    return NextResponse.redirect(url, 302);
  } catch (e) {
    console.error('google wallet link failed', e);
    return NextResponse.json({ error: 'Could not create the Google Wallet link. Please try again or use the saved QR image.' }, { status: 502 });
  }
}
