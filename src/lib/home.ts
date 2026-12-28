import { cashierGuard, getSession } from './auth';

/**
 * Where an already signed-in visitor belongs, or null. Checked against the database (not just the cookie),
 * so a disabled account sees the sign-in screen instead of bouncing between pages.
 */
export async function signedInHome(includeCashier = true): Promise<string | null> {
  const s = await getSession();
  if (s) return s.role === 'ACCOUNTANT' ? '/accounts' : '/reception';
  if (includeCashier && (await cashierGuard()).r) return '/cashier';
  return null;
}
