import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  const rows = await prisma.auditLog.findMany({
    where: q ? { OR: [{ actor: { contains: q, mode: 'insensitive' } }, { action: { contains: q, mode: 'insensitive' } }, { target: { contains: q, mode: 'insensitive' } }] } : {},
    orderBy: { createdAt: 'desc' }, take: 300
  });
  return NextResponse.json(rows.map((r) => ({ id: r.id, at: r.createdAt, actor: r.actor, role: r.actorRole, action: r.action, target: r.target, details: r.details })));
}
