import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import type { Restaurant } from '@prisma/client';
import { prisma } from './db';
import { clearFailures, isBlocked, recordFailure } from './throttle';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const USERNAME = /^[a-z0-9._-]{2,30}$/;
const NO_MATCH = '$2a$10$GGw1l2HtmViR/Zgut0trqOgbUAIGbvvVaUciqRMJjjOZrsbJEbKWu';

type Checked = { r: Restaurant; user?: { id: string; sv: number; name: string }; res?: undefined } | { res: NextResponse; r?: undefined };

/**
 * Partner ID + password, with the shared attempt limit. Used by the web cashier and the terminal.
 * No username means the partner's main sign-in; with a username, that extra user's own password.
 */
export async function checkMerchant(restaurantId: unknown, pin: unknown, ip: string, username?: unknown): Promise<Checked> {
  const id = String(restaurantId ?? '').trim().slice(0, 64);
  const name = String(username ?? '').trim().toLowerCase();
  // Counted per user, so one person's typos don't lock out their colleagues.
  const userKeys = [`cashier:id:${id.toLowerCase()}${name ? `:${name.slice(0, 30)}` : ''}`], ipKeys = [`cashier:ip:${ip}`];
  const keys = [...userKeys, ...ipKeys];
  const fail = (error: string, status: number) => ({ res: NextResponse.json({ error }, { status }) });
  if ((await isBlocked(ipKeys)) || (await isBlocked(userKeys, 50))) return fail('Too many attempts. Try again in 5 minutes.', 429);
  const r = UUID.test(id)
    ? await prisma.restaurant.findUnique({ where: { id } })
    : /^[A-Za-z0-9_-]{1,20}$/.test(id) ? await prisma.restaurant.findUnique({ where: { code: id } }) : null;
  const u = r && USERNAME.test(name) ? await prisma.partnerUser.findUnique({ where: { restaurantId_username: { restaurantId: r.id, username: name } } }) : null;
  const hash = name ? u?.passwordHash : r?.pinCode;
  const ok = await bcrypt.compare(String(pin ?? ''), hash ?? NO_MATCH);
  if (!r || !hash || !ok) { await recordFailure(keys); return fail('Wrong partner ID, username or password', 401); }
  if (!r.active) return fail('This partner account is disabled. Contact the account owner.', 403);
  if (u && !u.active) return fail('This user is disabled. Contact the account owner.', 403);
  await clearFailures(keys);
  return { r, user: u ? { id: u.id, sv: u.sessionVersion, name: u.name } : undefined };
}
