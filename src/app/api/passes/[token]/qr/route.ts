import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { prisma } from '@/lib/db';
import { appUrl } from '@/lib/brand';
export const runtime = 'nodejs';

// Public (the token in the address is the credential). Used for the link preview in WhatsApp, "Save QR image" and the email.
export async function GET(_: Request, { params }: { params: { token: string } }) {
  const w = await prisma.guestWallet.findUnique({ where: { passToken: params.token }, select: { id: true } });
  if (!w) return new NextResponse('Not found', { status: 404 });
  const base = appUrl();
  const value = base ? `${base}/pass/${params.token}` : params.token;
  const png = await QRCode.toBuffer(value, { width: 600, margin: 2, errorCorrectionLevel: 'M', type: 'png' });
  return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, immutable' } });
}
