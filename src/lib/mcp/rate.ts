// Call rate limit for /mcp: 60 calls a minute per token. Fixed window held in memory; it is a brake against a runaway
// client, not billing, so a restart resetting it is fine. (Daily caps on writes live in the tools, not here.)
export const MCP_CALLS_PER_MINUTE = 60;

/** Calls a workspace may make in 24 hours, all its tokens together, every plan. Far above any person's use (the busiest real day so far is
 *  about a hundred calls); it stops a client left looping round the clock, whose traffic would cost more than the plan pays. */
export const MCP_CALLS_PER_DAY = 3000;
const DAY_MS = 86_400_000;

const windows = new Map<string, { start: number; n: number }>();
const days = new Map<string, { start: number; n: number }>();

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

/** Counts one call of the workspace. Returns 0 when allowed, otherwise the seconds until its 24 hours are over. */
export function takeWorkspaceCall(tenantId: string, now = Date.now(), limit = MCP_CALLS_PER_DAY): number {
  if (days.size > 5000) for (const [k, w] of days) if (now - w.start >= DAY_MS) days.delete(k);
  const w = days.get(tenantId);
  if (!w || now - w.start >= DAY_MS) {
    days.set(tenantId, { start: now, n: 1 });
    return 0;
  }
  if (w.n >= limit) return Math.max(1, Math.ceil((w.start + DAY_MS - now) / 1000));
  w.n += 1;
  return 0;
}

export function resetRateForTests(): void {
  windows.clear();
  days.clear();
}
