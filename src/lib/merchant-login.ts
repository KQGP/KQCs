import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import type { Restaurant } from '@prisma/client';
import { prisma } from './db';
import { clearFailures, isBlocked, recordFailure } from './throttle';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Merchant ID + password, with the shared attempt limit. Used by the web cashier and the terminal. */
export async function checkMerchant(restaurantId: unknown, pin: unknown, ip: string): Promise<{ r: Restaurant; res?: undefined } | { res: NextResponse; r?: undefined }> {
  const id = String(restaurantId ?? '').trim();
  const keys = [`cashier:id:${id.toLowerCase()}`, `cashier:ip:${ip}`];
  const fail = (error: string, status: number) => ({ res: NextResponse.json({ error }, { status }) });
  if (await isBlocked(keys)) return fail('Too many attempts. Try again in 5 minutes.', 429);
  const r = UUID.test(id)
    ? await prisma.restaurant.findUnique({ where: { id } })
    : /^[A-Za-z0-9_-]{1,20}$/.test(id) ? await prisma.restaurant.findUnique({ where: { code: id } }) : null;
  const ok = await bcrypt.compare(String(pin ?? ''), r?.pinCode ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi');
  if (!r || !ok) { await recordFailure(keys); return fail('Wrong restaurant ID or password', 401); }
  if (!r.active) return fail('This merchant account is disabled. Contact the account owner.', 403);
  await clearFailures(keys);
  return { r };
}
