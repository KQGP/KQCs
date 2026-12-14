/** The product name. The organisation that uses it (a hotel, a group…) is set with ORG_NAME. */
export const APP_NAME = 'KQCs';

// Old setting names (HOTEL_*) keep working so an existing deployment does not break.
export const orgName = () => process.env.ORG_NAME || process.env.HOTEL_NAME || APP_NAME;
export const orgAddress = () => process.env.ORG_ADDRESS || process.env.HOTEL_ADDRESS || '';
export const orgVat = () => process.env.ORG_VAT_NUMBER || process.env.HOTEL_VAT_NUMBER || '';
export const orgIssuer = () => ({ name: orgName(), address: orgAddress(), vat: orgVat() });
export const ownerPassword = () => process.env.OWNER_PASSWORD || process.env.HOTEL_ADMIN_PASSWORD || '';
