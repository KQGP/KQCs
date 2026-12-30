/** The human-friendly card number, e.g. C-00042. It is a reference only and can never be used to pay. */
export const cardLabel = (n: number) => `C-${String(n).padStart(5, '0')}`;

/** The number inside a search such as "C-00042" or "42". Null for names, phone numbers and IDs. */
export function parseCardNo(q: string): number | null {
  const m = q.trim().match(/^(?:c-?)?0*([1-9]\d{0,6})$/i);
  return m ? Number(m[1]) : null;
}
