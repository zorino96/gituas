// What "Your AI app" (/app/mcp) shows from facts already read: the three ticks and the six ready sentences. Pure.

import { aiAppWords, type AiPlatform } from "@/lib/i18n/ai-app-words";
import type { Lang } from "@/lib/i18n/lang";
import type { FirstScreenConnections } from "@/lib/chat/connect-first";

const ORDER: readonly AiPlatform[] = ["IG", "FB", "WA", "TG", "TT", "YT"];

/** The platforms with a connected account, in the order the sentences are taken. */
export function connectedPlatforms(c: FirstScreenConnections): AiPlatform[] {
  const on: Record<AiPlatform, boolean | undefined> = { IG: c.instagram, FB: c.facebook, WA: c.whatsapp, TG: c.telegram, TT: c.tiktok, YT: c.youtube };
  return ORDER.filter((p) => on[p]);
}

/** Six sentences for what is connected: one of each platform in turn, so a second platform is seen at once. */
export function requestsFor(connected: readonly AiPlatform[], lang: Lang): string[] {
  const all = aiAppWords(lang).requests;
  if (!connected.length) return [...all.none];
  const out: string[] = [];
  for (let i = 0; out.length < 6 && i < 6; i++) for (const p of connected) if (out.length < 6) out.push(all[p][i]);
  return out;
}

/** The one sentence that makes a standing rule, for where rules can act; TikTok and YouTube have none, so Instagram's is said. */
export function ruleRequest(connected: readonly AiPlatform[], lang: Lang): string {
  const p = connected.find((x) => x === "IG" || x === "FB" || x === "WA" || x === "TG") ?? "IG";
  return aiAppWords(lang).requests[p][1];
}

/** A connect handshake alone is over within this time; a use after it is a request of the person's. */
export const FIRST_USE_AFTER_MS = 2 * 60_000;

export const usedAfterConnect = (grants: readonly { createdAt: Date; lastUsedAt: Date | null }[]): boolean =>
  grants.some((g) => !!g.lastUsedAt && g.lastUsedAt.getTime() - g.createdAt.getTime() > FIRST_USE_AFTER_MS);

export interface AiTicks {
  /** Step 1: an account on any platform is connected. */
  account: boolean;
  /** Step 2: an AI app holds a live connection (or a key that was used). */
  added: boolean;
  /** Step 3: the AI app has been asked for something. */
  used: boolean;
}

export function ticksOf(i: {
  connected: readonly AiPlatform[];
  liveGrant: boolean;
  usedKey: boolean;
  /** An audit row "mcp.tool": a change made through an AI app. */
  toolRow: boolean;
  /** A standing rule in a workspace that never used the in-app chat: rules are made only there and through MCP. */
  mcpRule: boolean;
  grants: readonly { createdAt: Date; lastUsedAt: Date | null }[];
}): AiTicks {
  return { account: i.connected.length > 0, added: i.liveGrant || i.usedKey, used: i.toolRow || i.mcpRule || usedAfterConnect(i.grants) };
}

export const allTicked = (t: AiTicks): boolean => t.account && t.added && t.used;
