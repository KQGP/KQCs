import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Readex_Pro } from 'next/font/google';
import { Providers } from '@/components/Lang';
import { UIProvider } from '@/components/ui';

const font = Readex_Pro({ subsets: ['latin', 'arabic'], variable: '--font-ui', display: 'swap' });

export const metadata: Metadata = { title: 'KQCs', manifest: '/manifest.json' };
export const viewport: Viewport = { themeColor: '#5b3df5', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${font.variable}`}>
      <body className="font-sans"><Providers><UIProvider>{children}</UIProvider></Providers></body>
    </html>
  );
}
