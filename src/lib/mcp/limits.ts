// The daily fences of the MCP write tools. They share the chat's own counters (a post counts in the same 15 a day, a change in the
// same 40 a day), so the chat and an AI app can not together do more than the workspace allows; outbound words (a public reply or a
// private message) have their own day and hour fences on top. A call that did not happen gives its places back.
import { baghdadDay, takeDaily } from "@/lib/ai/slots";
import { ACTIONS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR, POSTS_PER_DAY } from "@/lib/chat/budget";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";

// The same metric names the chat uses (src/lib/chat/confirm.ts); the outbound ones are ours.
export const ACTIONS_METRIC = "chat_action_day";
export const POSTS_METRIC = "chat_post_day";
export const OUTBOUND_METRIC = "mcp_outbound_day";
export const outboundHourMetric = (now = Date.now()): string => `mcp_outbound_h_${new Date(now + 3 * 3_600_000).toISOString().slice(0, 13)}`;

export type WriteKind = "post" | "reply" | "message";

export interface Taken {
  metric: string;
}

export type TakeResult = { ok: true; taken: Taken[] } | { ok: false; sentence: string };

/** Places given back for a call that did not happen. */
export async function giveBackSlots(tenantId: string, taken: readonly Taken[]): Promise<void> {
  for (const t of taken) {
    await db.usage.updateMany({ where: { tenantId, month: baghdadDay(), metric: t.metric, count: { gt: 0 } }, data: { count: { decrement: 1 } } }).catch(() => undefined);
  }
}

/**
 * Takes this call's place in every fence it belongs to. The first fence that is full refuses the call (with the plain sentence and
 * the count left, which is 0 for the fence that refused) and gives back what was taken before it.
 */
export async function takeSlots(tenantId: string, kind: WriteKind, now = Date.now()): Promise<TakeResult> {
  const w = mcpWords("en").refuse;
  const steps: { metric: string; cap: number; sentence: string }[] =
    kind === "post"
      ? [
          { metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) },
          { metric: POSTS_METRIC, cap: POSTS_PER_DAY, sentence: w.postLeft(0) },
        ]
      : [
          { metric: outboundHourMetric(now), cap: MCP_OUTBOUND_PER_HOUR, sentence: w.burst },
          { metric: OUTBOUND_METRIC, cap: MCP_OUTBOUND_PER_DAY, sentence: kind === "reply" ? w.replyLeft(0) : w.messageLeft(0) },
          { metric: ACTIONS_METRIC, cap: ACTIONS_PER_DAY, sentence: w.actionLeft(0) },
        ];
  const taken: Taken[] = [];
  for (const s of steps) {
    if ((await takeDaily(tenantId, s.metric, 1, s.cap)) < 1) {
      await giveBackSlots(tenantId, taken);
      return { ok: false, sentence: s.sentence };
    }
    taken.push({ metric: s.metric });
  }
  return { ok: true, taken };
}

export interface Left {
  posts: number;
  changes: number;
  outbound: number;
}

/** What is left of today's fences (null when it cannot be read: the call already happened and is not undone by that). */
export async function leftToday(tenantId: string): Promise<Left | null> {
  try {
    const rows = await db.usage.findMany({ where: { tenantId, month: baghdadDay(), metric: { in: [ACTIONS_METRIC, POSTS_METRIC, OUTBOUND_METRIC] } }, select: { metric: true, count: true } });
    const used = (m: string) => rows.find((r) => r.metric === m)?.count ?? 0;
    const left = (cap: number, m: string) => Math.max(0, cap - used(m));
    return { posts: left(POSTS_PER_DAY, POSTS_METRIC), changes: left(ACTIONS_PER_DAY, ACTIONS_METRIC), outbound: left(MCP_OUTBOUND_PER_DAY, OUTBOUND_METRIC) };
  } catch {
    return null;
  }
}
