// Remembers, in this browser only, that a connect was started, so a person who comes back without finishing (the browser's Back, a closed
// platform page) is told what to do next. Pure apart from the storage handed in, so it is tested as it is.
import type { FirstButton, FirstScreenConnections } from "@/lib/chat/connect-first";

export type StartedPlatform = Exclude<FirstButton, "WA" | "TG">;
export const STARTED_KEY = "gm_connect_started";
/** After this long the person is on a new visit; the note would only confuse. */
export const STARTED_FOR_MS = 30 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const CONNECTED: Record<StartedPlatform, keyof FirstScreenConnections> = { FB: "facebook", IG: "instagram", TT: "tiktok", YT: "youtube" };

export function rememberStarted(store: Store, platform: StartedPlatform, now: number): void {
  try {
    store.setItem(STARTED_KEY, JSON.stringify({ p: platform, at: now }));
  } catch {
    /* not remembered */
  }
}

export function forgetStarted(store: Store): void {
  try {
    store.removeItem(STARTED_KEY);
  } catch {
    /* nothing to forget */
  }
}

/** The platform whose connect was started here lately and is still not connected, or null. */
export function unfinishedIn(store: Store, connections: FirstScreenConnections, now: number): StartedPlatform | null {
  try {
    const row = JSON.parse(store.getItem(STARTED_KEY) ?? "null") as { p?: unknown; at?: unknown } | null;
    if (!row || typeof row.p !== "string" || !Object.prototype.hasOwnProperty.call(CONNECTED, row.p) || typeof row.at !== "number") return null;
    const platform = row.p as StartedPlatform;
    if (now - row.at > STARTED_FOR_MS || now < row.at - 60_000 || connections[CONNECTED[platform]]) return null;
    return platform;
  } catch {
    return null;
  }
}
