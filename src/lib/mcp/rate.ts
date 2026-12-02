// Call rate limit for /mcp: 60 calls a minute per token. Fixed window held in memory; it is a brake against a runaway
// client, not billing, so a restart resetting it is fine. (Daily caps on writes live in the tools, not here.)
export const MCP_CALLS_PER_MINUTE = 60;

const windows = new Map<string, { start: number; n: number }>();

/** Counts one call. Returns 0 when allowed, otherwise the seconds to wait. */
export function takeCall(id: string, now = Date.now(), limit = MCP_CALLS_PER_MINUTE): number {
  if (windows.size > 5000) for (const [k, w] of windows) if (now - w.start >= 60_000) windows.delete(k);
  const w = windows.get(id);
  if (!w || now - w.start >= 60_000) {
    windows.set(id, { start: now, n: 1 });
    return 0;
  }
  if (w.n >= limit) return Math.max(1, Math.ceil((w.start + 60_000 - now) / 1000));
  w.n += 1;
  return 0;
}

export function resetRateForTests(): void {
  windows.clear();
}
