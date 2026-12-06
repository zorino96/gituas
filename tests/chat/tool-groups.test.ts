import { beforeEach, describe, expect, it, vi } from "vitest";

// Tool groups in the owner chat: the tools of a group are described to the model only once more_tools opened the group, a call to a closed
// group's tool is turned back with a message that names the way, and a group an earlier turn of the same chat used is open from the start.

const shop = vi.hoisted(() => ({
  fbList: [{ id: "fb1", name: "Page one" }] as { id: string; name: string }[],
  igList: [] as { id: string; name: string }[],
}));
const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findUnique: vi.fn() },
  product: { findMany: vi.fn(), findFirst: vi.fn() },
  order: { findFirst: vi.fn() },
  scheduledPost: { findFirst: vi.fn() },
  usage: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-10-20") }));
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
vi.mock("@/app/app/data", async () => {
  const { scopedAccount } = await import("@/lib/oauth/account-scope");
  // The newest connection is the last one; a chosen account narrows the lookup to itself, as the real loadConnections does.
  const one = (list: { id: string; name: string }[], chosen?: string) => {
    const c = chosen ? list.find((a) => a.id === chosen) : list[list.length - 1];
    return c ? { connected: true, accountId: c.id, name: c.name } : { connected: false };
  };
  const refs = (list: { id: string; name: string }[]) => list.map((a) => ({ id: a.id, name: a.name, avatarUrl: null }));
  return {
    loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: refs(shop.fbList), META_INSTAGRAM: refs(shop.igList), TIKTOK: [], YOUTUBE: [] })),
    loadConnections: vi.fn(async () => ({
      META_FACEBOOK: one(shop.fbList, scopedAccount("META_FACEBOOK")),
      META_INSTAGRAM: one(shop.igList, scopedAccount("META_INSTAGRAM")),
      TIKTOK: { connected: false },
      YOUTUBE: { connected: false },
    })),
    loadPosts: vi.fn(),
    loadConversations: vi.fn(),
  };
});
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (lang: string) => (lang === "ar" ? ar : lang === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: vi.fn(async () => ({ aiUsd: 2, videos: { LITE: 16, PRO: 0 } })) }));
vi.mock("@/lib/ai/image", () => ({ imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: vi.fn(() => true) }));
vi.mock("@/app/app/actions", () => ({
  publishAction: vi.fn(),
  saveWhatsAppAction: vi.fn(),
  replyToCommentAction: vi.fn(),
  setCommentHiddenAction: vi.fn(),
  sendMessageAction: vi.fn(),
}));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));
vi.mock("@/lib/chat/verify", () => ({ verifyChange: vi.fn(async () => undefined), verifyForModel: vi.fn() }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));
vi.mock("@/lib/chat/system-news", () => ({ systemPromptNews: () => "system" }));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...store }));


import { z } from "zod";
import { runTurn } from "@/lib/chat/loop";
import { more_tools } from "@/lib/chat/tools/reads-groups";
import type { ChatThread } from "@/lib/chat/store";
import { defineRead, type ChatEvent, type ReadTool } from "@/lib/chat/types";

const insta = vi.fn(async () => ({ data: { questions: ["How much?"] } }));
const iceBreakers: ReadTool = defineRead({
  name: "get_ice_breakers",
  description: "the Instagram quick questions",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: () => "reading",
  run: insta,
});
const plain: ReadTool = defineRead({
  name: "plain_read",
  description: "always on",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: () => "reading",
  run: async () => ({ data: { ok: true } }),
});

type Step = { text: string; toolCalls: { id: string; name: string; args: string }[]; model: string; usage: { in: number; out: number }; finish: null };
const say1 = (text: string): Step => ({ text, toolCalls: [], model: "m", usage: { in: 1, out: 1 }, finish: null });
const call = (id: string, name: string, args: object = {}): Step => ({ text: "", toolCalls: [{ id, name, args: JSON.stringify(args) }], model: "m", usage: { in: 1, out: 1 }, finish: null });

/** Runs one turn with scripted model steps; returns the tool names and the messages each step saw. */
async function turn(steps: Step[], history: unknown[] = []) {
  let n = 0;
  store.loadMessages.mockResolvedValue(history);
  store.runsOfThread.mockResolvedValue([]);
  store.appendMessage.mockImplementation(async (_t: string, m: { role: string; content?: string; toolCalls?: unknown; toolCallId?: string; meta?: unknown }) => ({
    id: `m${++n}`, seq: n + 100, role: m.role, content: m.content ?? "", meta: m.meta ?? null, toolCalls: m.toolCalls ?? null, toolCallId: m.toolCallId ?? null, tainted: false, createdAt: new Date(),
  }));
  store.updateMessage.mockImplementation(async (id: string) => ({ id, seq: 9, role: "assistant", content: "", meta: null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
  store.setTaintedSeq.mockResolvedValue(undefined);
  const seen: { tools: string[]; messages: { role: string; content: unknown }[] }[] = [];
  const script = [...steps];
  const events: ChatEvent[] = [];
  await runTurn(
    { actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: "go", attachments: [], review: true, autonomy: "ASK", ownerFacts: [], emit: (e) => events.push(e) },
    {
      step: (async (i: { tools: { function: { name: string } }[]; messages: { role: string; content: unknown }[] }) => {
        seen.push({ tools: i.tools.map((t) => t.function.name), messages: i.messages.map((m) => ({ role: m.role, content: m.content })) });
        return script.shift()!;
      }) as never,
      tools: [plain, iceBreakers, more_tools],
      snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }),
      now: Date.now,
    },
  );
  return seen;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("tool groups in the loop", () => {
  it("does not describe a group's tools until the group is opened", async () => {
    const seen = await turn([say1("hi")]);
    expect(seen[0].tools).toEqual(expect.arrayContaining(["plain_read", "more_tools"]));
    expect(seen[0].tools).not.toContain("get_ice_breakers");
  });

  it("turns back a call to a closed group's tool without running it, and names the way", async () => {
    const seen = await turn([call("c1", "get_ice_breakers"), say1("ok")]);
    expect(insta).not.toHaveBeenCalled();
    const back = JSON.stringify(seen[1].messages.at(-1));
    expect(back).toContain("more_tools");
    expect(back).toContain("instagram");
  });

  it("opens the group with more_tools: the tool is offered from the next step and then runs", async () => {
    const seen = await turn([call("c1", "more_tools", { group: "instagram" }), call("c2", "get_ice_breakers"), say1("done")]);
    expect(seen[0].tools).not.toContain("get_ice_breakers");
    expect(seen[1].tools).toContain("get_ice_breakers");
    expect(insta).toHaveBeenCalledTimes(1);
  });

  it("keeps a group open when an earlier turn of the chat used one of its tools", async () => {
    const earlier = [
      { id: "h1", seq: 1, role: "user", content: "questions?", meta: null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() },
      { id: "h2", seq: 2, role: "assistant", content: "Here.", meta: null, toolCalls: [{ id: "x1", name: "get_ice_breakers", args: "{}" }], toolCallId: null, tainted: false, createdAt: new Date() },
    ];
    const seen = await turn([call("c1", "get_ice_breakers"), say1("done")], earlier);
    expect(seen[0].tools).toContain("get_ice_breakers");
    expect(insta).toHaveBeenCalledTimes(1);
  });

  it("rejects a group name that does not exist", async () => {
    const seen = await turn([call("c1", "more_tools", { group: "nope" }), say1("ok")]);
    expect(JSON.stringify(seen[1].messages.at(-1))).toContain("invalid arguments");
  });
});
