/** The calendar month a usage row belongs to, as "YYYY-MM" (UTC). */
export function monthKey(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}
