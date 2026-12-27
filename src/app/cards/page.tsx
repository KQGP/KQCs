import type { Metadata } from 'next';
import { currentDevice, deviceCards } from '@/lib/customer-device';
import CardList from './CardList';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My coupons · KQCs', robots: { index: false, follow: false } };

export default async function CardsPage() {
  const dev = await currentDevice();
  return <CardList cards={dev ? await deviceCards(dev.id) : []} />;
}
