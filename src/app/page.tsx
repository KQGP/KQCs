import { redirect } from 'next/navigation';
import { signedInHome } from '@/lib/home';
import Home from './Home';
export const dynamic = 'force-dynamic';

export default async function Page() {
  const to = await signedInHome();
  if (to) redirect(to);
  return <Home />;
}
