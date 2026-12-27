import { redirect } from 'next/navigation';
import { signedInHome } from '@/lib/home';
export const dynamic = 'force-dynamic';

export default async function LoginLayout({ children }: { children: React.ReactNode }) {
  const to = await signedInHome(false); // a signed-in cashier may still want the staff sign-in
  if (to) redirect(to);
  return children;
}
