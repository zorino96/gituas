/**
 * The visitor's address, for rate limits and one-per-visitor counters.
 *
 * The app runs behind Railway's edge only. The edge sets X-Real-IP to the connecting client, so
 * that is the one header we trust first. X-Forwarded-For is a list the CLIENT can pre-fill, and each
 * proxy appends the address it saw at the END, so the LEFT-most entry is attacker-controlled
 * and the RIGHT-most one is the hop our own edge saw. Never key a limit on the first entry.
 */
type HeaderSource = { get(name: string): string | null };

export function clientIp(headers: HeaderSource): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const parts = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[parts.length - 1] || "unknown";
}
