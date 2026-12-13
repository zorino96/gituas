import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The call that failed in a real chat: the model sent the whole rule as a JSON STRING ({"spec":"{...}"}). Here the same call goes through
// the real loop, the real preview_rule and create_rule, the post lookup and the store, with Meta and the database faked.

const db = vi.hoisted(() => ({
  usage: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  modelOverlay: { findUnique: vi.fn(), upsert: vi.fn() },
  shopRule: { findMany: vi.fn(), count: vi.fn(), create: vi.fn() },
  conversationMessage: { findMany: vi.fn() },
  store: { findUnique: vi.fn() },
  postAutomation: { findFirst: vi.fn(), count: vi.fn() },
  tenant: { findUnique: vi.fn() },
}));
const chat = vi.hoisted(() => ({
  claimRun: vi.fn(), cancelRun: vi.fn(), finishRun: vi.fn(), loadMessages: vi.fn(), runsOfThread: vi.fn(), appendMessage: vi.fn(), updateMessage: vi.fn(), createRun: vi.fn(), setTaintedSeq: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1), baghdadDay: () => "2026-12-13" }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async (_s: unknown, platform: string) => ({ platform, accountId: "ig1", token: "TOK" })) }));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({
  cleanAttachments: () => [],
  runShopToolNamed: vi.fn(),
  postProblem: vi.fn(),
  resolveShop: vi.fn(async () => ({ ok: true, store: { id: "s1", name: "Shop A", igUsername: null, fbPageId: "111", igUserId: "ig1" }, productId: null, productName: null, shopName: "Shop A", shopCount: 1 })),
}));
vi.mock("@/app/app/data", () => ({ loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true, accountId: "111" }, META_INSTAGRAM: { connected: true, accountId: "ig1" }, TIKTOK: {}, YOUTUBE: {} })) }));
vi.mock("@/lib/chat/verify", () => ({ verifyChange: vi.fn(async () => undefined), verifyForModel: vi.fn() }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...chat }));

import { runTurn } from "@/lib/chat/loop";
import { argsHashOf, type ChatThread } from "@/lib/chat/store";
import { RULE_READ_TOOLS } from "@/lib/chat/tools/reads-rules";
import { RULE_WRITE_TOOLS } from "@/lib/chat/tools/writes-rules";
import { defineRead, type ChatTool } from "@/lib/chat/types";
import { matchTrigger } from "@/lib/shop/rules/match";
import { parseRuleSpec } from "@/lib/shop/rules/spec";
import { z } from "zod";

const LINK = "https://www.instagram.com/p/DAbCdEfGh12/";
const TEXT = "سڵاو گیان 🌹\nئەدرەس: هەولێر، شەقامی \"گوڵان\"";
const spec = {
  v: 1,
  name: "Address to commenters",
  trigger: { channel: "comment", platforms: ["META_INSTAGRAM"], posts: [{ post: LINK }], productCard: "replace" },
  actions: [{ do: "reply", texts: { default: TEXT } }],
  limits: { perDay: 200 },
  examples: [{ text: "جوانە", match: true }],
};
const moreTools = defineRead({ name: "more_tools", description: "x", schema: z.object({ group: z.string() }), kinds: ["shop"], permission: "read", risk: "read", label: () => "x", run: async () => ({ data: {} }) });

async function turn(calls: { name: string; args: unknown }[]) {
  const steps = [
    ...calls.map((c, i) => ({ text: "", toolCalls: [{ id: `c${i}`, name: c.name, args: JSON.stringify(c.args) }], model: "m", usage: { in: 1, out: 1 }, finish: null })),
    { text: "Done.", toolCalls: [], model: "m", usage: { in: 1, out: 1 }, finish: null },
  ];
  const results: string[] = [];
  await runTurn(
    { actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: `Whoever comments on ${LINK} send them: ${TEXT}`, attachments: [], review: true, autonomy: "ASK", ownerFacts: [], emit: () => undefined },
    {
      step: (async (i: { messages: { role: string; content: string }[] }) => {
        results.splice(0, results.length, ...i.messages.filter((m) => m.role === "tool").map((m) => m.content));
        return steps.shift()!;
      }) as never,
      tools: [moreTools, ...RULE_READ_TOOLS, ...RULE_WRITE_TOOLS] as ChatTool[],
      snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }),
      now: Date.now,
    },
  );
  return results;
}

beforeEach(() => {
  process.env.SHOP_RULES_ENABLED = "1";
  let n = 0;
  const message = (id: string, m: Record<string, unknown>) => ({ id, seq: ++n, role: "assistant", content: "", meta: null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date(), ...m });
  chat.appendMessage.mockImplementation(async (_t: string, m: Record<string, unknown>) => message(`m${n + 1}`, { role: m.role, content: m.content ?? "" }));
  chat.updateMessage.mockImplementation(async (id: string) => message(id, {}));
  chat.claimRun.mockResolvedValue(true);
  chat.loadMessages.mockResolvedValue([]);
  chat.runsOfThread.mockResolvedValue([]);
  const run = { id: "r1", threadId: "th1", tenantId: "t1", userId: "u1", decidedBy: null, expiresAt: new Date(Date.now() + 60_000), createdAt: new Date() };
  chat.createRun.mockImplementation(async (i: { args: unknown }) => ({ ...run, ...i, argsHash: argsHashOf(i.args), status: "PROPOSED" }));
  chat.finishRun.mockImplementation(async (_id: string, p: { status: string; error?: string }) => ({ ...run, tool: "create_rule", risk: "standing", args: {}, card: { title: "t", lines: [] }, result: null, error: p.error ?? null, status: p.status }));
  db.shopRule.findMany.mockResolvedValue([]);
  db.shopRule.count.mockResolvedValue(0);
  db.shopRule.create.mockResolvedValue({ id: "new1" });
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.store.findUnique.mockResolvedValue({ automationEnabled: true, pausedReason: null, tenantId: "t1", plan: "PRO", expiryDays: 30, stopBefore: null });
  db.postAutomation.findFirst.mockResolvedValue(null);
  db.postAutomation.count.mockResolvedValue(0);
  db.tenant.findUnique.mockResolvedValue(null);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "17895695668004550", shortcode: "DAbCdEfGh12", permalink: LINK, caption: "Coats", timestamp: "2026-12-10T08:00:00+0000" }] }) })));
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a rule sent as a JSON string, through the whole chat turn", () => {
  it("is tried and saved as the rule it says: any comment on that one post, the owner's exact text", async () => {
    const sent = { spec: JSON.stringify(spec) };
    const results = await turn([{ name: "more_tools", args: { group: "rules" } }, { name: "preview_rule", args: sent }, { name: "create_rule", args: sent }]);
    expect(results.join("\n")).not.toContain("invalid arguments");
    expect(results[1]).toContain('"valid":true');
    expect(results[2]).toContain('"status":"done"');

    expect(db.shopRule.create).toHaveBeenCalledTimes(1);
    const stored = parseRuleSpec(db.shopRule.create.mock.calls[0][0].data.spec);
    if (!stored.ok) throw new Error(stored.issues.join("; "));
    expect(stored.spec.actions).toMatchObject([{ do: "reply", texts: { default: TEXT } }]);
    const on = (postIds?: string[]) => matchTrigger(stored.spec.trigger, { channel: "comment", platform: "META_INSTAGRAM", postIds, text: "anything", viaVoice: false, c: null }).ok;
    expect([on(["17895695668004550"]), on(["17895695668004551"]), on([]), on(undefined)]).toEqual([true, false, false, false]);
  });

  it("a wrong rule inside the string is refused with what is wrong in it, and nothing is stored", async () => {
    const results = await turn([{ name: "more_tools", args: { group: "rules" } }, { name: "create_rule", args: { spec: JSON.stringify({ ...spec, trigger: { ...spec.trigger, posts: [] } }) } }]);
    expect(results[1]).toContain("spec.trigger.posts");
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });
});
