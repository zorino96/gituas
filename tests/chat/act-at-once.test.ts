import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Owner order 2026-12-11: the chat is a conversation. What the person asks for runs at once and the chat says so in words; only a delete
// (and, after strangers' words, a private message to a person the owner did not name) waits for Confirm. A retried step never runs twice.

const db = vi.hoisted(() => ({
  usage: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  modelOverlay: { findUnique: vi.fn(), upsert: vi.fn() },
}));
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-12-11") }));
const store = vi.hoisted(() => ({
  claimRun: vi.fn(),
  cancelRun: vi.fn(),
  finishRun: vi.fn(),
  loadMessages: vi.fn(),
  runsOfThread: vi.fn(),
  appendMessage: vi.fn(),
  updateMessage: vi.fn(),
  createRun: vi.fn(),
  setTaintedSeq: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => slots);
vi.mock("@/lib/chat/verify", () => ({ verifyChange: vi.fn(async () => undefined), verifyForModel: vi.fn() }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...store }));

import type { Actor } from "@/lib/chat/confirm";
import { runTurn } from "@/lib/chat/loop";
import { argsHashOf, type ChatThread } from "@/lib/chat/store";
import { defineRead, defineWrite, type ChatEvent, type ChatTool, type Risk } from "@/lib/chat/types";

const actor: Actor = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" };
const execute = vi.fn();

const write = (name: string, risk: Exclude<Risk, "read">, extra: { to?: string; long?: boolean } = {}) =>
  defineWrite({
    name,
    description: name,
    schema: z.object({ text: z.string(), number: z.string().optional() }).strict(),
    kinds: ["shop"],
    permission: "publish",
    risk,
    ...(extra.long ? { long: true } : {}),
    label: () => "working",
    card: async () => ({ title: name, lines: extra.to ? [{ label: "To", value: extra.to }] : [] }),
    execute,
  });

/** A read tool whose result was written by strangers (a list of comments or messages). */
const readComments = defineRead({
  name: "list_things",
  description: "reads",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "read",
  risk: "read",
  untrusted: true,
  label: () => "reading",
  run: async () => ({ data: { items: [{ text: "hello from a customer" }] } }),
});

async function turn(o: { tools: ChatTool[]; calls: { name: string; args: Record<string, unknown> }[]; text?: string }) {
  let n = 0;
  store.appendMessage.mockImplementation(async (_t: string, m: { role: string; content: string; meta?: unknown }) => ({ id: `m${++n}`, seq: n, role: m.role, content: m.content ?? "", meta: m.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
  store.updateMessage.mockImplementation(async (id: string, patch: { meta?: unknown }) => ({ id, seq: 90, role: "assistant", content: "", meta: patch.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
  const steps = [
    ...o.calls.map((c) => ({ text: "", toolCalls: [{ id: "x", name: c.name, args: JSON.stringify(c.args) }], model: "m", usage: { in: 1, out: 1 }, finish: null })),
    { text: "Done.", toolCalls: [], model: "m", usage: { in: 1, out: 1 }, finish: null },
  ];
  const results: string[] = [];
  const events: ChatEvent[] = [];
  const outcome = await runTurn(
    { actor, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: o.text ?? "do it", attachments: [], review: true, autonomy: "ASK", ownerFacts: [], emit: (e) => events.push(e) },
    {
      step: (async (i: { messages: { role: string; content: string }[] }) => {
        results.splice(0, results.length, ...i.messages.filter((m) => m.role === "tool").map((m) => m.content));
        return steps.shift()!;
      }) as never,
      tools: o.tools,
      snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }),
      now: Date.now,
    },
  );
  return { results, outcome, events };
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue({ ok: true, text: "Done: here is the link." });
  slots.takeDaily.mockResolvedValue(1);
  store.claimRun.mockResolvedValue(true);
  store.cancelRun.mockResolvedValue(undefined);
  store.loadMessages.mockResolvedValue([]);
  store.runsOfThread.mockResolvedValue([]);
  store.setTaintedSeq.mockResolvedValue(undefined);
  store.createRun.mockImplementation(async (i: { card: unknown; args: unknown; tool: string; risk: string }) => ({ id: "r1", threadId: "th1", tenantId: "t1", userId: "u1", ...i, argsHash: argsHashOf(i.args), status: "PROPOSED", decidedBy: null, expiresAt: new Date(Date.now() + 60_000), createdAt: new Date() }));
  store.finishRun.mockImplementation(async (_id: string, patch: { status: string; error?: string; result?: unknown }) => ({ id: "r1", threadId: "th1", tool: "t", risk: "public", args: {}, card: { title: "t", lines: [] }, status: patch.status, error: patch.error ?? null, result: patch.result ?? null, decidedBy: "AUTO", expiresAt: new Date(Date.now() + 60_000) }));
});

describe("what the person asks for runs at once", () => {
  for (const risk of ["low", "money", "public", "outbound", "standing"] as const) {
    it(`runs a ${risk} change in the turn, with no card and no Confirm, under the default setting`, async () => {
      const { results, outcome } = await turn({ tools: [write("do_it", risk)], calls: [{ name: "do_it", args: { text: "hi" } }] });
      expect(store.claimRun).toHaveBeenCalledWith("r1", "AUTO", expect.any(Number));
      expect(execute).toHaveBeenCalledTimes(1);
      expect(results.join("\n")).toContain('"status":"done"');
      expect(results.join("\n")).not.toContain("awaiting_confirmation");
      expect(outcome.pending).toBe(0);
    });
  }

  it("runs a long tool (a picture) in the turn too", async () => {
    const { results } = await turn({ tools: [write("make_pic", "money", { long: true })], calls: [{ name: "make_pic", args: { text: "a ring" } }] });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(results.join("\n")).toContain('"status":"done"');
  });

  it("tells the model what was done (the tool's own sentence), so that it can answer in words", async () => {
    const { results } = await turn({ tools: [write("post_it", "public")], calls: [{ name: "post_it", args: { text: "hi" } }] });
    expect(results.join("\n")).toContain("here is the link");
  });
});

describe("a delete still asks", () => {
  it("holds a destructive change as a card: nothing is claimed or run, and the model is told it is not done", async () => {
    const { results, outcome } = await turn({ tools: [write("remove_it", "destructive")], calls: [{ name: "remove_it", args: { text: "x" } }] });
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(results.join("\n")).toContain("awaiting_confirmation");
    expect(results.join("\n")).toMatch(/press Confirm/);
    expect(outcome.pending).toBe(1);
  });
});

describe("after customers' words (the turn read comments or messages)", () => {
  it("still runs a post, a setting or a standing rule", async () => {
    for (const risk of ["public", "low", "standing", "money"] as const) {
      execute.mockClear();
      store.claimRun.mockClear();
      await turn({ tools: [readComments, write("do_it", risk)], calls: [{ name: "list_things", args: {} }, { name: "do_it", args: { text: "x" } }] });
      expect(execute, risk).toHaveBeenCalledTimes(1);
    }
  });

  it("still runs a public reply to a comment", async () => {
    await turn({ tools: [readComments, write("reply_to_comment", "outbound", { to: "Sara" })], calls: [{ name: "list_things", args: {} }, { name: "reply_to_comment", args: { text: "thanks" } }] });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("still sends a private message to the person the owner named", async () => {
    await turn({ text: "write to Ahmed that it is ready", tools: [readComments, write("send_message", "outbound", { to: "Ahmed Karim" })], calls: [{ name: "list_things", args: {} }, { name: "send_message", args: { text: "ready" } }] });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("holds a private message to a person the owner did not name", async () => {
    const { results, outcome } = await turn({ text: "write to Ahmed that it is ready", tools: [readComments, write("send_message", "outbound", { to: "Sara" })], calls: [{ name: "list_things", args: {} }, { name: "send_message", args: { text: "ready" } }] });
    expect(execute).not.toHaveBeenCalled();
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(results.join("\n")).toContain("awaiting_confirmation");
    expect(outcome.pending).toBe(1);
  });

  it("holds a private message whose recipient cannot be read from the card", async () => {
    await turn({ tools: [readComments, write("send_message", "outbound")], calls: [{ name: "list_things", args: {} }, { name: "send_message", args: { text: "ready" } }] });
    expect(execute).not.toHaveBeenCalled();
  });

  it("holds a setting that sends buyers to a phone number the owner never wrote, and runs the one the owner wrote", async () => {
    const calls = (number: string) => [{ name: "list_things", args: {} }, { name: "set_number", args: { text: "x", number } }];
    await turn({ text: "set my order number to 0750 123 4567", tools: [readComments, write("set_number", "standing")], calls: calls("07709998877") });
    expect(execute).not.toHaveBeenCalled();
    await turn({ text: "set my order number to 0750 123 4567", tools: [readComments, write("set_number", "standing")], calls: calls("07501234567") });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("holds a delete", async () => {
    await turn({ tools: [readComments, write("remove_it", "destructive")], calls: [{ name: "list_things", args: {} }, { name: "remove_it", args: { text: "x" } }] });
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not hold a private message when no customer text was read in this turn", async () => {
    await turn({ tools: [write("send_message", "outbound", { to: "Sara" })], calls: [{ name: "send_message", args: { text: "ready" } }] });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("a retried step never runs twice", () => {
  it("answers from the run that exists already and does not execute again", async () => {
    store.createRun.mockImplementation(async (i: { card: unknown; args: unknown; tool: string; risk: string }) => ({ id: "r1", threadId: "th1", ...i, status: "DONE", decidedBy: "AUTO", expiresAt: new Date(Date.now() + 60_000) }));
    const { results } = await turn({ tools: [write("post_it", "public")], calls: [{ name: "post_it", args: { text: "hi" } }] });
    expect(execute).not.toHaveBeenCalled();
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(results.join("\n")).toContain('"status":"done"');
  });

  it("does not run when another caller claimed the run first", async () => {
    store.claimRun.mockResolvedValue(false);
    const { results } = await turn({ tools: [write("post_it", "public")], calls: [{ name: "post_it", args: { text: "hi" } }] });
    expect(execute).not.toHaveBeenCalled();
    expect(results.join("\n")).toContain("already_handled");
  });
});

describe("the same change is never sent twice in one turn", () => {
  it("answers already_done when the model repeats a post with the same arguments", async () => {
    const { results } = await turn({ tools: [write("post_it", "public")], calls: [{ name: "post_it", args: { text: "hi" } }, { name: "post_it", args: { text: "hi" } }] });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(results.join("\n")).toContain("already_done");
  });

  it("still runs a second post with other words", async () => {
    await turn({ tools: [write("post_it", "public")], calls: [{ name: "post_it", args: { text: "hi" } }, { name: "post_it", args: { text: "bye" } }] });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe("a nested argument sent as a JSON string", () => {
  const rule = { v: 1, words: ["price"] };
  const card = vi.fn(async () => ({ title: "rule", lines: [] }));
  const ruleTool = defineWrite({
    name: "create_rule",
    description: "x",
    schema: z.object({ spec: z.object({ v: z.literal(1), words: z.array(z.string()) }).strict() }).strict(),
    kinds: ["shop"],
    permission: "publish",
    risk: "destructive",
    label: () => "working",
    card,
    execute,
  });
  it("is opened before the card, and the opened form is what is stored for Confirm", async () => {
    const { results } = await turn({ tools: [ruleTool], calls: [{ name: "create_rule", args: { spec: JSON.stringify(rule) } }] });
    expect(results.join("\n")).not.toContain("invalid arguments");
    expect(card).toHaveBeenCalledWith(expect.anything(), { spec: rule });
    expect(store.createRun).toHaveBeenCalledWith(expect.objectContaining({ args: { spec: rule } }));
  });
});
