import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The turn loop: a failing model call is tried once more on the default chain, the allowance stops a turn for good, and the working
// limits (steps, tool calls per step, cost cap, deadline, daily fences) are the generous ones the owner decided on 2026-12-07.

const store = vi.hoisted(() => ({
  loadMessages: vi.fn(),
  runsOfThread: vi.fn(),
  appendMessage: vi.fn(),
  updateMessage: vi.fn(),
  setTaintedSeq: vi.fn(),
  createRun: vi.fn(),
  claimRun: vi.fn(),
}));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...store }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/chat/confirm", () => ({ currentAccounts: () => ({}), executeClaimedRun: vi.fn(), toolCtx: () => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 100_000 }) }));
vi.mock("@/lib/ai/attachments", () => ({ turnContent: async (text: string) => ({ content: text, untrusted: false, unseen: [] }) }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));
vi.mock("@/lib/chat/system-news", () => ({ systemPromptNews: () => "system" }));

import { AllowanceExhausted, type ChatStepResult } from "@/lib/ai/chat";
import { ACTIONS_PER_DAY, LIMITS, NO_CAP, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR, POSTS_PER_DAY } from "@/lib/chat/budget";
import { runTurn, type TurnDeps } from "@/lib/chat/loop";
import { say } from "@/lib/chat/text";
import { defineRead, type ChatEvent } from "@/lib/chat/types";
import type { ChatThread } from "@/lib/chat/store";

let ran = 0;
const ping = defineRead({
  name: "ping",
  description: "a read",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "read",
  risk: "read",
  label: () => "reading",
  run: async () => {
    ran++;
    return { data: { ok: true } };
  },
});

const ok = (text: string, over: Partial<ChatStepResult> = {}): ChatStepResult => ({ text, toolCalls: [], model: "main/haiku", usage: { in: 10, out: 10 }, finish: null, ...over });
const calls = (n: number): ChatStepResult => ok("", { toolCalls: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: "ping", args: "{}" })) });

async function turn(step: (o: { model?: string }) => Promise<ChatStepResult>, model?: string, escalateModel?: string) {
  const events: ChatEvent[] = [];
  const seen: (string | undefined)[] = [];
  const deps: TurnDeps = {
    step: (async (o: { model?: string }) => {
      seen.push(o.model);
      return step(o);
    }) as never,
    tools: [ping],
    snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }),
    now: Date.now,
    model,
    escalateModel,
  };
  const out = await runTurn(
    { actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: "reply to everyone", attachments: [], review: false, autonomy: "ASK", ownerFacts: [], emit: (e) => events.push(e) },
    deps,
  );
  return { out, events, seen };
}

beforeEach(() => {
  ran = 0;
  let n = 0;
  store.loadMessages.mockResolvedValue([]);
  store.runsOfThread.mockResolvedValue([]);
  store.appendMessage.mockImplementation(async (_t: string, m: { role: string; content: string; meta?: unknown }) => ({ id: `m${++n}`, seq: n, role: m.role, content: m.content ?? "", meta: m.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
  store.updateMessage.mockImplementation(async (id: string, patch: { meta?: unknown }) => ({ id, seq: 9, role: "assistant", content: "", meta: patch.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
  store.setTaintedSeq.mockResolvedValue(undefined);
});

describe("the working limits", () => {
  it("are the generous ones: 15 steps, 12 tool calls a step, a 1 USD cost cap, 150 s, and a lock longer than the deadline", () => {
    expect([LIMITS.maxSteps, LIMITS.maxToolCallsPerStep, LIMITS.turnCostCapMicro, LIMITS.deadlineMs]).toEqual([15, 12, 1_000_000, 150_000]);
    expect(LIMITS.lockMs).toBeGreaterThan(LIMITS.deadlineMs + 10_000);
  });

  it("have no daily count on changes, posts or outbound sends for a shop (owner decision 2026-12-07)", () => {
    expect([ACTIONS_PER_DAY, POSTS_PER_DAY, MCP_OUTBOUND_PER_DAY, MCP_OUTBOUND_PER_HOUR]).toEqual([NO_CAP, NO_CAP, NO_CAP, NO_CAP]);
  });

  it("honours 12 tool calls of one step (none is skipped)", async () => {
    const replies = [calls(12), ok("Done.")];
    const { out } = await turn(async () => replies.shift()!);
    expect(ran).toBe(12);
    expect(out.answered).toBe(true);
    expect(out.steps).toBe(2);
  });

  it("skips only the calls beyond 12 in a step", async () => {
    const replies = [calls(14), ok("Done.")];
    await turn(async () => replies.shift()!);
    expect(ran).toBe(12);
  });

  it("goes on past the old 6 steps (a long job of 10 steps finishes)", async () => {
    let i = 0;
    const { out } = await turn(async () => (i++ < 10 ? calls(1) : ok("All done.")));
    expect(out.steps).toBe(11);
    expect(out.error).toBeUndefined();
  });
});

describe("a failing model call", () => {
  it("is tried once more on the default chain (the picked model left out) and the turn answers", async () => {
    const { out, seen } = await turn(async (o) => {
      if (o.model) throw new Error("boom");
      return ok("Hello.");
    }, "google/gemini-4-neon");
    expect(seen).toEqual(["google/gemini-4-neon", undefined]);
    expect(out).toMatchObject({ answered: true });
    expect(out.error).toBeUndefined();
    expect(out.steps).toBe(1);
  });

  it("stays on the default chain for the rest of the turn after a fall-back", async () => {
    const replies = [calls(1), ok("Done.")];
    const { seen } = await turn(async (o) => {
      if (o.model) throw Object.assign(new Error("slow"), { name: "TimeoutError" });
      return replies.shift()!;
    }, "google/gemini-4-neon");
    expect(seen).toEqual(["google/gemini-4-neon", undefined, undefined]);
  });

  it("treats an empty answer like a failure", async () => {
    const { out, seen } = await turn(async (o) => (o.model ? ok("") : ok("Second try.")), "google/gemini-4-neon");
    expect(seen).toEqual(["google/gemini-4-neon", undefined]);
    expect(out.answered).toBe(true);
    expect(out.error).toBeUndefined();
  });

  it("gives up with aiStopped after the one retry also fails (when work was done), and says unavailable when nothing was", async () => {
    const none = await turn(async () => {
      throw new Error("down");
    }, "google/gemini-4-neon");
    expect(none.seen).toHaveLength(2);
    expect(none.out).toMatchObject({ answered: false, error: "unavailable" });

    let i = 0;
    const later = await turn(async () => {
      if (i++ === 0) return calls(1);
      throw new Error("down");
    });
    expect(later.out).toMatchObject({ answered: true, error: "unavailable" });
    expect(store.appendMessage.mock.calls.some((c) => (c[1] as { content: string }).content === say("aiStopped", "en"))).toBe(true);
  });

  it("is not retried when the allowance is used up", async () => {
    const { out, seen } = await turn(async () => {
      throw new AllowanceExhausted();
    }, "google/gemini-4-neon");
    expect(seen).toHaveLength(1);
    expect(out).toMatchObject({ answered: false, error: "allowance" });
  });
});

describe("an Auto turn that becomes multi-step work", () => {
  it("moves from the cheap model to the strong one from the fourth model call", async () => {
    let i = 0;
    const { seen, out } = await turn(async () => (i++ < 4 ? calls(1) : ok("Done.")), "deepseek/deepseek-v4-flash", "anthropic/claude-opus-5.5");
    expect(seen).toEqual(["deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-flash", "anthropic/claude-opus-5.5", "anthropic/claude-opus-5.5"]);
    expect(out.answered).toBe(true);
  });

  it("also moves up from the default chain (no model picked), and stays put without an escalation model", async () => {
    let i = 0;
    const up = await turn(async () => (i++ < 3 ? calls(1) : ok("Done.")), undefined, "anthropic/claude-opus-5.5");
    expect(up.seen).toEqual([undefined, undefined, undefined, "anthropic/claude-opus-5.5"]);
    let j = 0;
    const flat = await turn(async () => (j++ < 5 ? calls(1) : ok("Done.")), "deepseek/deepseek-v4-flash");
    expect(new Set(flat.seen)).toEqual(new Set(["deepseek/deepseek-v4-flash"]));
  });

  it("does not climb back once a call failed and the turn is on the default chain", async () => {
    let i = 0;
    const { seen } = await turn(async (o) => {
      if (o.model) throw new Error("down");
      return i++ < 5 ? calls(1) : ok("Done.");
    }, "deepseek/deepseek-v4-flash", "anthropic/claude-opus-5.5");
    expect(seen.slice(1).every((m) => m === undefined)).toBe(true);
  });

  it("does not climb back to the strong model after it failed, even when the turn began on the default chain", async () => {
    let i = 0;
    const { seen } = await turn(async (o) => {
      if (o.model) throw new Error("down");
      return i++ < 6 ? calls(1) : ok("Done.");
    }, undefined, "anthropic/claude-opus-5.5");
    // the call at step 3 tries Opus once, fails, and every later call stays on the default chain
    expect(seen.filter((m) => m === "anthropic/claude-opus-5.5")).toHaveLength(1);
  });
});
