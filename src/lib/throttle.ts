import { waitUntil } from '@vercel/functions';
import { Prisma } from '@prisma/client';
import { prisma } from './db';

// Failed-login counters live in the database, so they survive serverless restarts and are shared by all instances.
const WINDOW_MS = 5 * 60_000;

export async function isBlocked(keys: string[], max = 8): Promise<boolean> {
  if (!keys.length) return false;
  const rows = await prisma.loginAttempt.findMany({
    where: { key: { in: keys } },
    select: { count: true, windowStart: true }
  });
  const now = Date.now();
  return rows.some((a) => now - a.windowStart.getTime() < WINDOW_MS && a.count >= max);
}

export async function recordFailure(keys: string[]) {
  if (!keys.length) return;
  const now = new Date();
  const cutoff = new Date(now.getTime() - WINDOW_MS);
  // Single atomic upsert for all keys (no sequential findUnique + upsert loop).
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO login_attempts (key, count, window_start)
    SELECT k, 1, ${now}
    FROM unnest(${keys}::text[]) AS k
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN login_attempts.window_start > ${cutoff} THEN login_attempts.count + 1 ELSE 1 END,
      window_start = CASE WHEN login_attempts.window_start > ${cutoff} THEN login_attempts.window_start ELSE ${now} END
  `);
  // Opportunistically purge expired rows in the background (~5% of failures).
  if (Math.random() < 0.05) {
    waitUntil(prisma.loginAttempt.deleteMany({ where: { windowStart: { lt: cutoff } } }).then(() => undefined).catch(() => {}));
  }
}

export const clearFailures = (keys: string[]) =>
  keys.length ? prisma.loginAttempt.deleteMany({ where: { key: { in: keys } } }) : Promise.resolve({ count: 0 });
