/**
 * "Server-side cookies": the phone keeps one long random key in a cookie; the database keeps which cards
 * belong to it. Only the key's hash is stored, so a database leak can't be used to pay.
 */
import crypto from 'crypto';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { prisma } from './db';
import { fmt } from './money';

const COOKIE = 'kqcs_dev';
const hash = (k: string) => crypto.createHash('sha256').update(k).digest('hex');
const readKey = async () => { const k = (await cookies()).get(COOKIE)?.value; return k && /^[A-Za-z0-9_-]{43}$/.test(k) ? k : null; };

export type MyCard = { id: string; cardNo: number; token: string; guest: string; room: string; company: string; balance: string; expiresAt: string; stopped: boolean; phones: number };

export async function currentDevice(): Promise<{ id: string; key: string } | null> {
  const key = await readKey();
  if (!key) return null;
  const d = await prisma.customerDevice.findUnique({ where: { keyHash: hash(key) }, select: { id: true } });
  return d ? { id: d.id, key } : null;
}

export function keepDevice(res: NextResponse, key: string) {
  res.cookies.set(COOKIE, key, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 400 * 86400 });
}

/** Save a card on this phone, creating the phone's record on first use. */
export async function saveCard(walletId: string, qrVersion: number, userAgent: string) {
  let dev = await currentDevice();
  if (!dev) {
    const key = crypto.randomBytes(32).toString('base64url');
    const d = await prisma.customerDevice.create({ data: { keyHash: hash(key), label: userAgent.slice(0, 160) || null } });
    dev = { id: d.id, key };
  } else {
    await prisma.customerDevice.update({ where: { id: dev.id }, data: { lastSeenAt: new Date() } });
  }
  await prisma.deviceCard.upsert({
    where: { deviceId_walletId: { deviceId: dev.id, walletId } },
    create: { deviceId: dev.id, walletId, qrVersion },
    update: { qrVersion }
  });
  return dev;
}

/** Cards to list on this phone. Cancelled, expired and replaced-QR cards are left out. */
export async function deviceCards(deviceId: string): Promise<MyCard[]> {
  const rows = await prisma.deviceCard.findMany({
    where: { deviceId, wallet: { expiresAt: { gt: new Date() }, status: { not: 'EXPIRED' } } },
    orderBy: { addedAt: 'desc' },
    include: { wallet: { include: { company: { select: { name: true } }, devices: { select: { qrVersion: true } } } } }
  });
  return rows
    .filter(({ qrVersion, wallet: w }) => qrVersion === w.qrVersion && w.stopReason !== 'CANCELLED')
    .map(({ wallet: w }) => ({ id: w.id, cardNo: w.cardNo, token: w.passToken, guest: w.guestName, room: w.roomOrRef, company: w.company.name, balance: fmt(w.currentBalance), expiresAt: w.expiresAt.toISOString(), stopped: w.status === 'SUSPENDED', phones: w.devices.filter((d) => d.qrVersion === w.qrVersion).length }));
}
