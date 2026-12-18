/** The product name. The organisation that uses it (a hotel, a group…) is set with ORG_NAME. */
export const APP_NAME = 'KQCs';

// Old setting names (HOTEL_*) keep working so an existing deployment does not break.
export const orgName = () => process.env.ORG_NAME || process.env.HOTEL_NAME || APP_NAME;
export const orgAddress = () => process.env.ORG_ADDRESS || process.env.HOTEL_ADDRESS || '';
export const orgVat = () => process.env.ORG_VAT_NUMBER || process.env.HOTEL_VAT_NUMBER || '';
export const orgIssuer = () => ({ name: orgName(), address: orgAddress(), vat: orgVat() });
export const ownerPassword = () => process.env.OWNER_PASSWORD || process.env.HOTEL_ADMIN_PASSWORD || '';

/**
 * The public address of this site, without a trailing slash. APP_URL wins; if it is empty, Vercel's own production
 * domain is used. A missing "https://" is added. Nothing about the address is stored in the database.
 */
export function appUrl(): string {
  let u = (process.env.APP_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u.replace(/\/+$/, '');
}
