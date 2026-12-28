import { NextResponse } from 'next/server';
import { guard } from '@/lib/auth';
import { accounts } from '@/lib/accounts';
export const dynamic = 'force-dynamic';

export async function GET() {
  const g = await guard(['ADMIN', 'ACCOUNTANT']); if (g.res) return g.res;
  const [companies, partners] = await Promise.all([accounts('company'), accounts('partner')]);
  return NextResponse.json({ companies, partners });
}
