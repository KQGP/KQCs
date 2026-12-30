import { Prisma } from '@prisma/client';
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const fmt = (v: Prisma.Decimal.Value) => D(v).toFixed(2);

/** For merchant screens: a decline reason without the card's balance. */
export const hideBalance = (reason: string) => reason.startsWith('Insufficient Balance') ? 'Insufficient balance' : reason;

/** A plain amount such as "25" or "25.50". Rejects "1e3", "0x10", "Infinity" and huge values. */
export const isMoney = (v: unknown) => /^\d{1,9}(\.\d{0,2})?$/.test(String(v ?? '').trim());
