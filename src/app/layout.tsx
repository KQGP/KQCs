import './globals.css';
import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Sans, IBM_Plex_Sans_Arabic } from 'next/font/google';
import { Providers } from '@/components/Lang';
import { UIProvider } from '@/components/ui';

const latin = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-latin', display: 'swap' });
const arabic = IBM_Plex_Sans_Arabic({ subsets: ['arabic'], weight: ['400', '500', '600', '700'], variable: '--font-arabic', display: 'swap' });

export const metadata: Metadata = { title: 'KQCs', manifest: '/manifest.json' };
export const viewport: Viewport = { themeColor: '#0b5d4b', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${latin.variable} ${arabic.variable}`}>
      <body className="font-sans"><Providers><UIProvider>{children}</UIProvider></Providers></body>
    </html>
  );
}
