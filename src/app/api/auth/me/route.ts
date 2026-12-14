import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { emailConfigured } from '@/lib/mailer';
import { googleConfigured } from '@/lib/google';
import { orgName } from '@/lib/brand';
export const dynamic = 'force-dynamic';

export async function GET() {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({ name: s.name, role: s.role, owner: s.uid === 'owner', org: orgName(), emailEnabled: emailConfigured(), walletEnabled: googleConfigured() });
}
