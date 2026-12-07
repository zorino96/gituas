// What a chat may cost. A person's question is ONE chat turn however many model calls and tool calls it takes; every model call is
// metered against the workspace's AI allowance (src/lib/ai/meter.ts), and chat stops at the optional share of it so buyers' messages
// keep theirs. Looking things up through the quick buttons uses no model, so it costs no turn at all.

import type { SlotMetric } from "@/lib/ai/slots";

export const CHAT_SLOTS: SlotMetric = { month: "chat", day: "chat_day" };

/** aiUsd: the workspace's monthly AI allowance in USD. */
export function chatCaps(aiUsd: number): { month: number; day: number } {
  const month = Math.min(5_000, Math.max(10, Math.round(aiUsd * 120)));
  return { month, day: Math.min(500, Math.max(4, Math.ceil(month / 5))) };
}

/** A workspace with no shop has no allowance to count against: it gets a few turns, uncounted, to get started. */
export const NO_SHOP_CHAT_CAPS = { month: 6, day: 3 } as const;

/**
 * A news desk has no shop, so no AI allowance to meter against: its chat is bounded by plan-based turns and the per-turn cost cap
 * instead (the older desk assistant had 120 a month and 20 a day for everyone). Sized so that even the busiest plan's worst case is a
 * small part of what it pays. A frozen desk (trial over, nothing paid) gets no typed turns; a trial gets a few.
 */
export function newsChatCaps(i: { plan: string; reason: "paid" | "trial" | "legacy" | "frozen" }): { month: number; day: number } {
  if (i.reason === "frozen") return { month: 0, day: 0 };
  if (i.reason === "trial") return { month: 40, day: 10 };
  switch (i.plan) {
    case "LITE":
      return { month: 60, day: 12 };
    case "AUTO":
      return { month: 600, day: 120 };
    case "ENTERPRISE":
      return { month: 2_000, day: 400 };
    default:
      return { month: 150, day: 30 };
  }
}
export const NEWS_QUICK_PER_DAY = 60;

/** Shortcut buttons use no model, but they read live from Meta: a fence per day. */
export const CHAT_QUICK_PER_DAY = 150;
export const NO_SHOP_QUICK_PER_DAY = 30;

/**
 * What one chat turn costs the allowance at the assumed prices (a turn is two or three model calls of about 9,000 tokens in): the
 * turns the screen says are left never exceed what the rest of the allowance can pay for.
 */
export const TURN_COST_MICRO = 40_000;

/** Failed turns given back in a day: a failure that was paid for must not loop for free. */
export const CHAT_REFUNDS_PER_DAY = 5;

/**
 * Confirmed changes a workspace may make in a day, and posts among them (shared with the older assistant's counters). Owner decision
 * 2026-12-07: whatever the person asks must get done and AI cost is metered against the allowance, so these are only a fence against a
 * runaway, not a working limit (a promoter answering 80 comments is 80 changes).
 */
export const ACTIONS_PER_DAY = 1_000;
export const POSTS_PER_DAY = 100;
/** What AI apps connected through /mcp may send in a day (public replies and private messages together) and in one hour; every one also counts in ACTIONS_PER_DAY. */
export const MCP_OUTBOUND_PER_DAY = 1_000;
export const MCP_OUTBOUND_PER_HOUR = 300;
/** A news desk publishes many more stories than a shop posts: its fences are higher (the autopilot is not counted by either). */
export const NEWS_ACTIONS_PER_DAY = 120;
export const NEWS_POSTS_PER_DAY = 60;

export const LIMITS = {
  /** Model calls in one turn. */
  maxSteps: 15,
  /** Tool calls the loop honours from one model call (the rest are told to wait). */
  maxToolCallsPerStep: 12,
  /** The whole turn (the chat route's maxDuration is longer; Railway has no platform cap on a streamed request). */
  deadlineMs: 150_000,
  /** A model call is not started with less than this left. */
  minStepMs: 12_000,
  /** A change is run by itself only with this much of the turn left (a post can take 30 s); else it waits for Confirm. */
  autoRunMinMs: 25_000,
  /** One read tool. */
  readTimeoutMs: 10_000,
  /** Stop a turn that has cost more than this (micro-USD at the assumed prices). */
  turnCostCapMicro: 1_000_000,
  /** A card that nobody confirmed dies after this. */
  runTtlMs: 30 * 60_000,
  /** The thread lock: a turn that crashed frees its thread after this. Always longer than deadlineMs plus the closing work. */
  lockMs: 180_000,
  /** Typed turns one workspace may run at the same time (env CHAT_MAX_PARALLEL overrides; see maxParallel). */
  maxParallel: 3,
  /** Messages of history the model sees, and the characters they may take together. */
  historyMessages: 40,
  historyChars: 14_000,
  /** One message of history. */
  historyMessageChars: 1_500,
  /** The person's message. */
  userTextChars: 4_000,
} as const;

/** How many typed turns a workspace may run at once: CHAT_MAX_PARALLEL (1 to 10) or the default. */
export function maxParallel(env: string | undefined = process.env.CHAT_MAX_PARALLEL): number {
  const n = Number.parseInt(env ?? "", 10);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : LIMITS.maxParallel;
}
