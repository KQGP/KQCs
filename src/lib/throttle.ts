import { prisma } from './db';

// Failed-login counters live in the database, so they survive serverless restarts and are shared by all instances.
const WINDOW = 5 * 60_000;

export async function isBlocked(keys: string[], max = 8): Promise<boolean> {
  const rows = await prisma.loginAttempt.findMany({ where: { key: { in: keys } } });
  return rows.some((a) => Date.now() - a.windowStart.getTime() < WINDOW && a.count >= max);
}

export async function recordFailure(keys: string[]) {
  for (const key of keys) {
    const a = await prisma.loginAttempt.findUnique({ where: { key } });
    const fresh = !!a && Date.now() - a.windowStart.getTime() < WINDOW;
    await prisma.loginAttempt.upsert({
      where: { key },
      create: { key, count: 1, windowStart: new Date() },
      update: fresh ? { count: { increment: 1 } } : { count: 1, windowStart: new Date() }
    });
  }
}

export const clearFailures = (keys: string[]) => prisma.loginAttempt.deleteMany({ where: { key: { in: keys } } });
