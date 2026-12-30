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

/** What the gate reads for one incoming platform: null when this platform still answers. */
export function pausedFor(reason: string | null, platform: string): string | null {
  if (!isTokenMark(reason)) return reason;
  return (brokenSides(reason) as string[]).includes(platform) ? reason : null;
}
