import { NextResponse } from 'next/server';
export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set('staff', '', { path: '/', maxAge: 0 });
  return res;
}
