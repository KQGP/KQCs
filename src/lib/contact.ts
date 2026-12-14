const toAscii = (s: string) => s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));

/**
 * WhatsApp-ready number: digits only, with country code, no "+".
 * Saudi local formats (05xxxxxxxx or 5xxxxxxxx) get 966. Anything with + or 00 is taken as international. Returns null if it cannot be a phone number.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  const raw = toAscii(String(input ?? '')).trim();
  if (!raw) return null;
  const plus = raw.startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (!plus) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1);
    else if (/^5\d{8}$/.test(d)) d = '966' + d;
  }
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export const cleanEmail = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase();
export const isEmail = (s: string) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
