const OFFSET = 3 * 3600_000; // Riyadh is UTC+3, no DST
export const riyadhDate = (d = new Date()) => new Date(d.getTime() + OFFSET).toISOString().slice(0, 10);

/** Parse ?from=YYYY-MM-DD&to=YYYY-MM-DD as whole Riyadh days. */
export function parseRange(from?: string | null, to?: string | null) {
  const ok = (s?: string | null): s is string => {
    if (!s || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !isNaN(d.getTime()) && d.toISOString().startsWith(s);
  };
  const f = ok(from) ? from : riyadhDate();
  const t = ok(to) ? to : f;
  return { from: f, to: t, start: new Date(`${f}T00:00:00+03:00`), end: new Date(`${t}T23:59:59.999+03:00`) };
}
