import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// A card that asks "which model should I make it with?" (Card.choice) is answered only by a tap on one of its own options:
//  - the autonomy setting never runs it by itself (a video is not "long", so under Do-everything it would otherwise run before the question),
//  - Confirm with no option, or with an option the card did not offer, is refused and claims nothing,
//  - a tap puts the model into the run's arguments in the same update that claims the card (what runs is what was tapped),
//  - "always" is saved for the person only when ticked, and only after the claim was won,
//  - a plain card still confirms as before, and the approvals inbox does not offer to approve a question.

const db = vi.hoisted(() => ({
  usage: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  modelOverlay: { findUnique: vi.fn(), upsert: vi.fn() },
}));
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-12-11") }));
const store = vi.hoisted(() => ({
  getOwnRun: vi.fn(),
  claimRun: vi.fn(),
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

import { waitingToConfirm } from "@/app/app/assistant/chat-model";
import { decideRun, pendingRunItems, type Actor } from "@/lib/chat/confirm";
import { runTurn } from "@/lib/chat/loop";
import { choiceOf } from "@/lib/chat/media-choice";
import { indexTools } from "@/lib/chat/registry";
import { argsHashOf, runToDto, type ChatRun, type ChatThread } from "@/lib/chat/store";
import { defineWrite, type CardChoice, type ChatEvent, type WriteTool } from "@/lib/chat/types";

const choice: CardChoice = choiceOf(
  "picture",
  [
    { id: "google/gemini-nano-banana-2-lite", name: "Nano Banana 2 Lite", usd: 0.035 },
    { id: "google/gemini-nano-banana-3", name: "Nano Banana 3", usd: 0.039 },
  ],
  "en",
);
const ARGS = { idea: "a ring on marble" };
const execute = vi.fn();
const fake: WriteTool = defineWrite({
  name: "fake_media",
  description: "a picture",
  schema: z.object({ idea: z.string(), model: z.string().optional() }).strict(),
  kinds: ["shop"],
  permission: "publish",
  risk: "money",
  label: () => "working",
  card: async () => ({ title: "Picture", lines: [] }),
  execute,
});
const actor: Actor = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" };

const runRow = (card: unknown, args: Record<string, unknown> = ARGS, status = "PROPOSED") =>
  ({
    id: "r1",
    threadId: "th1",
    tenantId: "t1",
    userId: "u1",
    toolCallId: "c1",
    tool: "fake_media",
    args,
    argsHash: argsHashOf(args),
    risk: "money",
    autonomy: "ASK",
    tainted: false,
    card,
    status,
    decidedBy: null,
    decidedAt: null,
    result: null,
    error: null,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    finishedAt: null,
  }) as unknown as ChatRun;

const tap = (model: string | undefined, always?: boolean) => decideRun({ runId: "r1", action: "confirm", actor, tools: indexTools([fake]), review: true, deadline: Date.now() + 50_000, model, always });

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue({ ok: true, text: "Done." });
  slots.takeDaily.mockResolvedValue(1);
  store.claimRun.mockResolvedValue(true);
  store.loadMessages.mockResolvedValue([]);
  store.runsOfThread.mockResolvedValue([]);
  db.modelOverlay.findUnique.mockResolvedValue(null);
  db.modelOverlay.upsert.mockResolvedValue({});
  store.finishRun.mockImplementation(async (_id: string, patch: { status: string; error?: string }) => ({ ...runRow({ title: "Picture", lines: [], long: false, choice }), status: patch.status, error: patch.error ?? null }));
});

describe("a tap on an option of the question", () => {
  const withChoice = () => runRow({ title: "Picture", lines: [], long: false, choice });

  it("claims the card with the tapped model in its arguments (same update), then runs with it", async () => {
    store.getOwnRun.mockResolvedValue(withChoice());
    // after the claim the stored run carries the model, as the real update wrote it
    store.getOwnRun.mockResolvedValueOnce(withChoice()).mockResolvedValue(runRow({ title: "Picture", lines: [], long: false, choice }, { ...ARGS, model: "google/gemini-nano-banana-3" }, "RUNNING"));
    const r = await tap("google/gemini-nano-banana-3");
    expect(r).toMatchObject({ ok: true, run: { status: "DONE" } });
    expect(store.claimRun).toHaveBeenCalledWith("r1", "CONFIRMED", expect.any(Number), { ...ARGS, model: "google/gemini-nano-banana-3" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][1]).toEqual({ ...ARGS, model: "google/gemini-nano-banana-3" });
  });

  it("refuses Confirm with no option, or with a model the card did not offer, and claims nothing", async () => {
    store.getOwnRun.mockResolvedValue(withChoice());
    for (const model of [undefined, "", "openai/gpt-image-dear", "made/up"]) {
      const r = await tap(model);
      expect(r).toMatchObject({ ok: false, code: "badrequest" });
    }
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(slots.takeDaily).not.toHaveBeenCalled();
  });

  it("saves the person's always only when ticked, after the claim was won", async () => {
    store.getOwnRun.mockResolvedValue(withChoice());
    await tap("google/gemini-nano-banana-2-lite", false);
    expect(db.modelOverlay.upsert).not.toHaveBeenCalled();
    await tap("google/gemini-nano-banana-2-lite", true);
    expect(db.modelOverlay.upsert).toHaveBeenCalledTimes(1);
    expect(db.modelOverlay.upsert.mock.calls[0][0]).toMatchObject({ where: { key: "pref:media:t1:u1" }, update: { data: { picture: "google/gemini-nano-banana-2-lite" } } });
    // a lost race (the card was already taken) saves nothing
    db.modelOverlay.upsert.mockClear();
    store.claimRun.mockResolvedValue(false);
    await tap("google/gemini-nano-banana-2-lite", true);
    expect(db.modelOverlay.upsert).not.toHaveBeenCalled();
  });

  it("is a question on the screen only while it is one: the run's dto carries the options", () => {
    const dto = runToDto(withChoice());
    expect(dto.choice?.options.map((o) => o.id)).toEqual(["google/gemini-nano-banana-2-lite", "google/gemini-nano-banana-3"]);
    expect(dto.choice?.options[0].recommended).toBe(true);
    expect(runToDto(runRow({ title: "Picture", lines: [], long: false })).choice).toBeUndefined();
  });

  it("leaves a plain card exactly as it was: Confirm claims it with no new arguments", async () => {
    store.getOwnRun.mockResolvedValue(runRow({ title: "Picture", lines: [], long: false }));
    const r = await tap("google/gemini-nano-banana-3", true);
    expect(r).toMatchObject({ ok: true, run: { status: "DONE" } });
    expect(store.claimRun).toHaveBeenCalledWith("r1", "CONFIRMED", expect.any(Number), undefined);
    expect(db.modelOverlay.upsert).not.toHaveBeenCalled();
  });
});

describe("the claim itself", () => {
  it("writes the new arguments and their hash in the same update as the status", async () => {
    // the real claimRun (the file mocks the store's own) against a fake table
    const { claimRun: realClaimRun } = await vi.importActual<typeof import("@/lib/chat/store")>("@/lib/chat/store");
    const updateMany = vi.fn(async () => ({ count: 1 }));
    (db as unknown as { chatRun: { updateMany: typeof updateMany } }).chatRun = { updateMany };
    const args = { ...ARGS, model: "google/gemini-nano-banana-3" };
    expect(await realClaimRun("r1", "CONFIRMED", 1_000, args)).toBe(true);
    const call = (updateMany.mock.calls as unknown as [{ where: unknown; data: Record<string, unknown> }][])[0][0];
    expect(call.data).toMatchObject({ status: "RUNNING", decidedBy: "CONFIRMED", args, argsHash: argsHashOf(args) });
    await realClaimRun("r1", "AUTO", 1_000);
    const plain = (updateMany.mock.calls as unknown as [{ data: Record<string, unknown> }][])[1][0];
    expect(plain.data).not.toHaveProperty("args");
    expect(plain.data).not.toHaveProperty("argsHash");
  });
});

describe("the autonomy setting", () => {
  const asking = defineWrite({
    name: "fake_media",
    description: "a video",
    schema: z.object({ idea: z.string(), model: z.string().optional() }).strict(),
    kinds: ["shop"],
    permission: "publish",
    risk: "money",
    label: () => "working",
    card: async (_c, a) => ({ title: "Video", lines: [], ...(a.model ? {} : { choice }) }),
    execute,
  });

  async function propose(args: Record<string, unknown>) {
    let n = 0;
    store.appendMessage.mockImplementation(async (_t: string, m: { role: string; content: string; meta?: unknown }) => ({ id: `m${++n}`, seq: n, role: m.role, content: m.content ?? "", meta: m.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
    store.updateMessage.mockImplementation(async (id: string, patch: { meta?: unknown }) => ({ id, seq: 9, role: "assistant", content: "", meta: patch.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
    store.createRun.mockImplementation(async (i: { card: unknown; args: unknown; tool: string; risk: string }) => ({ ...runRow(i.card), ...i, status: "PROPOSED" }));
    store.setTaintedSeq.mockResolvedValue(undefined);
    const steps = [
      { text: "", toolCalls: [{ id: "x", name: "fake_media", args: JSON.stringify(args) }], model: "m", usage: { in: 1, out: 1 }, finish: null },
      { text: "Ready.", toolCalls: [], model: "m", usage: { in: 1, out: 1 }, finish: null },
    ];
    const toolResults: string[] = [];
    const events: ChatEvent[] = [];
    await runTurn(
      { actor, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: "make it", attachments: [], review: true, autonomy: "ALL", ownerFacts: [], emit: (e) => events.push(e) },
      {
        step: (async (o: { messages: { role: string; content: string }[] }) => {
          toolResults.push(...o.messages.filter((m) => m.role === "tool").map((m) => m.content));
          return steps.shift()!;
        }) as never,
        tools: [asking],
        snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }),
        now: Date.now,
      },
    );
    return toolResults.join("\n");
  }

  it("never runs a question by itself, even when it lets everything run; the model is told not to ask again or call again", async () => {
    const told = await propose({ idea: "a short ad" });
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(told).toContain("awaiting_confirmation");
    expect(told).toMatch(/quick-reply buttons/);
    expect(told).toMatch(/which model/);
    expect(told).toMatch(/do not call this tool again/i);
  });

  it("still runs by itself once a model is known (no question on the card)", async () => {
    await propose({ idea: "a short ad", model: "google/gemini-nano-banana-3" });
    expect(store.claimRun).toHaveBeenCalledWith(expect.anything(), "AUTO", expect.any(Number));
  });
});

describe("Confirm all", () => {
  it("never takes in a question: it waits for the tap on one option", () => {
    const base = { tool: "make_video", risk: "money" as const, title: "t", lines: [], status: "PROPOSED" as const, decidedBy: null, tainted: false, expiresAt: new Date(Date.now() + 600_000).toISOString(), long: false };
    const list = [
      { ...base, id: "plain" },
      { ...base, id: "ask", choice },
    ];
    expect(waitingToConfirm(list, Date.now()).map((r) => r.id)).toEqual(["plain"]);
  });
});

describe("the approvals inbox", () => {
  it("marks a question so that it is opened in its chat, never approved from the list", () => {
    const row = (card: unknown) => ({ id: "r", threadId: "t", risk: "money", tool: "make_picture", card, status: "PROPOSED", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), thread: { title: "x" } });
    const items = pendingRunItems([row({ title: "Picture", lines: [], choice }), row({ title: "Post", lines: [] })]);
    expect(items.map((i) => i.needsModel)).toEqual([true, undefined]);
  });
});
