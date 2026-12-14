import { Prisma } from '@prisma/client';
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const fmt = (v: Prisma.Decimal.Value) => D(v).toFixed(2);
