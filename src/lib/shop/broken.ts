// Store.pausedReason when Meta refuses one side's access: "token:META_INSTAGRAM" (or both, comma separated). Only that side is
// silent: the other Meta side, WhatsApp and Telegram keep answering. A bare "token" is the older mark, which did not say which
// side failed: both Meta sides. No imports: any side may use it.

export type MetaSide = "META_FACEBOOK" | "META_INSTAGRAM";
const SIDES: readonly MetaSide[] = ["META_FACEBOOK", "META_INSTAGRAM"];

/** The Meta sides a mark silences ([] when it is not a token mark). */
export function brokenSides(reason: string | null | undefined): MetaSide[] {
  if (reason === "token") return [...SIDES];
  if (!reason?.startsWith("token:")) return [];
  const named = reason.slice("token:".length).split(",");
  return SIDES.filter((s) => named.includes(s));
}

export const isTokenMark = (reason: string | null | undefined): boolean => !!reason && (reason === "token" || reason.startsWith("token:"));

/** The mark that silences exactly these sides; null when there is none left. */
export const markOf = (sides: readonly MetaSide[]): string | null => (sides.length ? `token:${SIDES.filter((s) => sides.includes(s)).join(",")}` : null);

/** The mark after `platform` failed too. WhatsApp and Telegram never mark a store. */
export function withBroken(reason: string | null | undefined, platform: MetaSide): string {
  return markOf([...brokenSides(reason), platform])!;
}

/** The mark after `platform` was connected again: only its own side is cleared (the older mark did not name a side: it goes whole). */
export function afterReconnect(reason: string | null | undefined, platform: MetaSide): string | null {
  return reason?.startsWith("token:") ? markOf(brokenSides(reason).filter((s) => s !== platform)) : null;
}

/** A rule's sides that are refused, and whether the mark leaves it nowhere to run (a refused Meta side stops it there only). */
export function ruleSides(reason: string | null | undefined, runsOn: readonly string[]): { stopped: MetaSide[]; paused: boolean } {
  const refused = brokenSides(reason);
  const stopped = refused.filter((s) => runsOn.includes(s));
  return { stopped, paused: !!reason && (stopped.length ? stopped.length === runsOn.length : !refused.length) };
}

/** What the gate reads for one incoming platform: null when this platform still answers. */
export function pausedFor(reason: string | null, platform: string): string | null {
  if (!isTokenMark(reason)) return reason;
  return (brokenSides(reason) as string[]).includes(platform) ? reason : null;
}
