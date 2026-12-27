import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { prisma } from '@/lib/db';
import { scanCode } from '@/lib/scancode';
export const runtime = 'nodejs';

// Public (the token in the address is the credential). Used for the link preview in WhatsApp, "Save QR image" and the email.
export async function GET(_: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const w = await prisma.guestWallet.findUnique({ where: { passToken: params.token }, select: { id: true, qrVersion: true } });
  if (!w) return new NextResponse('Not found', { status: 404 });
  const png = await QRCode.toBuffer(scanCode(w.id, w.qrVersion), { width: 600, margin: 2, errorCorrectionLevel: 'M', type: 'png' });
  return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, immutable' } });
}
