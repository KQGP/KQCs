import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { guard } from '@/lib/auth';
import { parseRange } from '@/lib/dates';
export const dynamic = 'force-dynamic';
const PAGE = 50;

type AuditQueryRow = {
  count: number;
  rows: { id: string; at: string; actor: string; role: string; action: string; target: string | null; details: unknown }[];
};

export async function GET(req: Request) {
  const g = await guard(['ADMIN']); if (g.res) return g.res;
  const u = new URL(req.url).searchParams;
  const q = (u.get('q') ?? '').trim();
  const fromParam = u.get('from');
  const toParam = u.get('to');
  const page = Math.min(100_000, Math.max(1, Math.floor(Number(u.get('page'))) || 1));
  const offset = (page - 1) * PAGE;

  const conds: Prisma.Sql[] = [];
  if (fromParam || toParam) {
    const { start, end } = parseRange(fromParam ?? '1970-01-01', toParam ?? '2999-12-31');
    conds.push(Prisma.sql`created_at >= ${start} AND created_at <= ${end}`);
  }
  if (q) {
    const like = `%${q}%`;
    conds.push(Prisma.sql`(actor ILIKE ${like} OR action ILIKE ${like} OR COALESCE(target, '') ILIKE ${like})`);
  }
  const whereSql = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;

  const [res] = await prisma.$queryRaw<AuditQueryRow[]>(Prisma.sql`
    SELECT
      (SELECT COUNT(*)::int FROM audit_log ${whereSql}) AS count,
      (
        SELECT COALESCE(json_agg(x ORDER BY x.at DESC, x.id DESC), '[]'::json)
        FROM (
          SELECT id::text AS id, created_at AS at, actor, actor_role AS role, action, target, details
          FROM audit_log
          ${whereSql}
          ORDER BY created_at DESC, id DESC
          LIMIT ${PAGE} OFFSET ${offset}
        ) x
      ) AS rows
  `);

  const count = Number(res?.count ?? 0);
  const rows = Array.isArray(res?.rows) ? res.rows : [];
  return NextResponse.json({ rows, count, page, pages: Math.max(1, Math.ceil(count / PAGE)) });
}
