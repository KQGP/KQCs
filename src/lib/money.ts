import { Prisma } from '@prisma/client';
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const fmt = (v: Prisma.Decimal.Value) => D(v).toFixed(2);

/** For merchant screens: a decline reason without the card's balance. */
export const hideBalance = (reason: string) => reason.startsWith('Insufficient Balance') ? 'Insufficient balance' : reason;
