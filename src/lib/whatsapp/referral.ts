// The Click-to-WhatsApp ad a buyer came from, as it is kept on the stored message (ConversationMessage.referral) and shown on the
// thread. Pure, so the rules are tested without a database.

import type { WaReferral } from "./webhook";

/** What the WhatsApp screen shows about a thread's ad: the ad's headline (or its source id when Meta sent no headline). */
export interface WaThreadAd {
  headline: string | null;
  sourceId: string | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A stored referral read back from JSON. Anything that is not a referral object gives null (the column may be empty for most rows). */
export function storedReferral(json: unknown): WaReferral | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  const sourceId = text(r.sourceId);
  const headline = text(r.headline);
  const body = text(r.body);
  if (!sourceId && !headline && !body) return null;
  return {
    sourceId,
    sourceType: text(r.sourceType),
    sourceUrl: text(r.sourceUrl),
    headline,
    body,
    mediaType: text(r.mediaType),
    ctwaClid: text(r.ctwaClid),
  };
}

/** The ad a thread came from: the first referral in it (the ad that started the chat), in time order. Null when none. */
export function adOfThread(rows: readonly { referral: unknown }[]): WaThreadAd | null {
  for (const row of rows) {
    const r = storedReferral(row.referral);
    if (r) return { headline: r.headline, sourceId: r.sourceId };
  }
  return null;
}
