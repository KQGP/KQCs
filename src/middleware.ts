import { NextResponse, type NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

type Role = 'ADMIN' | 'ACCOUNTANT' | 'STAFF';
const ALL: Role[] = ['ADMIN', 'ACCOUNTANT', 'STAFF'];
const HOME: Record<Role, string> = { ADMIN: '/reception', ACCOUNTANT: '/accounts', STAFF: '/reception' };
const encoder = new TextEncoder();

function rolesFor(path: string, method: string): Role[] {
  if (path.startsWith('/admin') || path.startsWith('/api/admin')) return ['ADMIN'];
  if (path.startsWith('/accounts') || path.startsWith('/api/accounts')) return ['ADMIN', 'ACCOUNTANT'];
  if (path.startsWith('/reception') || path.startsWith('/guests') || path.startsWith('/api/guests') || path.startsWith('/api/passes')) return ['ADMIN', 'STAFF'];
  if (path.startsWith('/api/companies')) return method === 'GET' ? ALL : ['ADMIN'];
  return ALL; // /account
}

// First line of defence. Every API route also checks the role itself (src/lib/auth.ts).
export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (/^\/api\/passes\/[^/]+\/(state|qr|google)$/.test(path)) return NextResponse.next(); // public: guest card refresh, QR image, Add to Google Wallet

  let role: Role | null = null;
  const token = req.cookies.get('staff')?.value;
  if (token && process.env.JWT_SECRET) {
    try {
      const { payload } = await jwtVerify(token, encoder.encode(process.env.JWT_SECRET), { algorithms: ['HS256'] });
      if (typeof payload.uid === 'string' && ALL.includes(payload.role as Role)) role = payload.role as Role;
    } catch { /* expired or invalid */ }
  }
  const isApi = path.startsWith('/api/');
  if (!role) {
    if (isApi) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    const url = req.nextUrl.clone(); url.pathname = '/login'; url.search = ''; url.searchParams.set('next', path);
    return NextResponse.redirect(url);
  }
  if (!rolesFor(path, req.method).includes(role)) {
    if (isApi) return NextResponse.json({ error: 'You do not have permission for this' }, { status: 403 });
    const url = req.nextUrl.clone(); url.pathname = HOME[role]; url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/guests', '/api/guests/:path*', '/reception/:path*', '/admin/:path*', '/accounts/:path*', '/account', '/api/admin/:path*', '/api/passes/:path*', '/api/accounts/:path*', '/api/companies']
};
