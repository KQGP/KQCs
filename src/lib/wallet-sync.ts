import { waitUntil } from '@vercel/functions';
import { prisma } from './db';
import { googleConfigured, googlePatch } from './google';

/** Refresh the Google Wallet pass (balance, status, QR) after something changed. Runs after the response is sent. */
export function syncWallets(ids: string[]) {
  if (!ids.length || !googleConfigured()) return;
  waitUntil((async () => {
    // Only guests who pressed "Add to Google Wallet" have a pass to update.
    const ws = await prisma.guestWallet.findMany({ where: { id: { in: ids }, walletAddedAt: { not: null } }, include: { company: true } });
    for (const w of ws) {
      try { await googlePatch(w, w.company.name); } catch (e) { console.error('wallet sync failed', w.id, e); }
    }
  })().catch((e) => console.error('wallet sync', e)));
}
