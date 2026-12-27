import { NextResponse } from 'next/server';
import { cashierGuard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

export async function GET() {
  const g = await cashierGuard(); if (g.res) return g.res;
  return NextResponse.json({ name: g.r.name, user: g.r.userName });
}
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set('cashier', '', { path: '/', maxAge: 0 });
  return res;
}
