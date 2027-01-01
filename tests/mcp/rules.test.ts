import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The owner's automatic rules over /mcp (owner decision 2026-12-16). The database and the shop lookup are replaced; the chat's rule tools, the
// confirm_token and the MCP wrapper are real. What is tested is ours: the tools and their scopes, the caller's own workspace only, the two-call
// confirm_token flow (the first call saves nothing; a token for other arguments, another rule or another workspace saves nothing), the
// "coming soon" answer while rules are switched off, and that managing a rule uses the "change" counter, never the monthly allowance.

const db = vi.hoisted(() => ({
  shopRule: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  ruleRun: { deleteMany: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
  conversationMessage: { findMany: vi.fn() },
  store: { findUnique: vi.fn(), findMany: vi.fn() },
  tenant: { findUnique: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
  auditLog: { create: vi.fn(), findFirst: vi.fn() },
  mcpApiKey: { findUnique: vi.fn() },
}));
const seen = vi.hoisted(() => ({ shopTenants: [] as string[] }));
const limits = vi.hoisted(() => ({ takeSlots: vi.fn(), giveBackSlots: vi.fn(), takeRead: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({
  cleanAttachments: () => [],
  runShopToolNamed: vi.fn(),
  postProblem: vi.fn(),
  resolveShop: vi.fn(async (tenantId: string) => {
    seen.shopTenants.push(tenantId);
    return { ok: true, store: { id: tenantId === "t1" ? "s1" : "s9", name: "Shop A", igUsername: null, fbPageId: "fb1", igUserId: null }, productId: null, productName: null, shopName: "Shop A", shopCount: 1 };
  }),
}));
vi.mock("@/app/app/data", () => ({
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true, accountId: "fb1" }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } })),
  loadAccountLists: vi.fn(),
}));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/mcp/limits", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/limits")>()), takeSlots: limits.takeSlots, giveBackSlots: limits.giveBackSlots, takeRead: limits.takeRead }));

import { issueConfirmToken } from "@/lib/chat/tools/confirm-token";
import type { McpAuth } from "@/lib/mcp/auth";
import { mcpTools } from "@/lib/mcp/tools";
import { RULES_SOON, ruleTools } from "@/lib/mcp/tools/rules";
import { TOOL_TEXT } from "@/lib/mcp/tools/text";
import { infoRule } from "../shop/rules-fixtures";

const RULE_NAMES = ["list_rules", "get_rule", "preview_rule", "list_rule_runs", "create_rule", "pause_rule", "resume_rule", "delete_rule"];
const auth = (over: Partial<McpAuth> = {}): McpAuth => ({ kind: "key", id: "k1", userId: "u1", tenantId: "t1", scopes: ["read", "post", "reply", "message"], role: "OWNER", ...over }) as McpAuth;
const tool = (name: string) => mcpTools.find((t) => t.name === name)!;
const call = (name: string, args: Record<string, unknown>, a = auth()) => tool(name).run(args, { auth: a });
/** The JSON on the first line of an answer. */
const json = (text: string) => JSON.parse(text.split("\n")[0].replace(/^[^{]*/, ""));
const tokenOf = (text: string): string => /"confirm_token":"([^"]+)"/.exec(text)?.[1] ?? "";

const NOW = new Date("2026-12-16T09:00:00Z");
const stored = (id: string, spec: unknown, over: Record<string, unknown> = {}) => ({
  id, tenantId: "t1", storeId: "s1", name: "Delivery info", sentence: "", status: "ACTIVE", version: 1, priority: 100, spec, specHash: "x",
  pausedReason: null, activatedAt: NOW, createdAt: NOW, updatedAt: NOW, store: { name: "Shop A", igUsername: null }, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  seen.shopTenants = [];
  process.env.SHOP_RULES_ENABLED = "1";
  process.env.AUTH_SECRET = "test-secret-for-rules";
  delete process.env.RULES_DRY_RUN;
  db.shopRule.findMany.mockResolvedValue([]);
  db.shopRule.findFirst.mockResolvedValue(null);
  db.shopRule.count.mockResolvedValue(2);
  db.shopRule.create.mockResolvedValue({ id: "new1" });
  db.shopRule.updateMany.mockResolvedValue({ count: 1 });
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.store.findUnique.mockResolvedValue({ automationEnabled: true, commentRepliesOff: false, pausedReason: null });
  db.store.findMany.mockResolvedValue([{ igUsername: null, name: "Shop A" }]);
  db.tenant.findUnique.mockResolvedValue({ whatsappNumber: null });
  db.tenantUiLang.findUnique.mockResolvedValue({ lang: "ckb" });
  db.auditLog.create.mockResolvedValue({});
  db.auditLog.findFirst.mockResolvedValue(null);
  db.mcpApiKey.findUnique.mockResolvedValue({ name: "Test key" });
  limits.takeSlots.mockResolvedValue({ ok: true, taken: [{ metric: "chat_action_day" }] });
  limits.giveBackSlots.mockResolvedValue(undefined);
  limits.takeRead.mockResolvedValue({ ok: true, taken: [{ metric: "mcp_read_day" }] });
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
  delete process.env.RULES_DRY_RUN;
});

describe("the rule tools on /mcp", () => {
  it("are listed: four reads (scope read) and four writes (scope message); create, resume and delete take a confirm_token, pause does not; the hash is never an argument", () => {
    expect(ruleTools.map((t) => t.name)).toEqual(RULE_NAMES);
    for (const n of RULE_NAMES) {
      const t = tool(n);
      expect(t, n).toBeDefined();
      expect(t.description, n).toBe(TOOL_TEXT[n]);
    }
    for (const n of ["list_rules", "get_rule", "preview_rule", "list_rule_runs"]) expect(tool(n).scope).toBe("read");
    for (const n of ["create_rule", "pause_rule", "resume_rule", "delete_rule"]) expect(tool(n).scope).toBe("message");
    for (const n of ["create_rule", "resume_rule", "delete_rule"]) expect(Object.keys(tool(n).inputSchema), n).toContain("confirm_token");
    expect(Object.keys(tool("pause_rule").inputSchema)).not.toContain("confirm_token");
    expect(Object.keys(tool("create_rule").inputSchema)).not.toContain("specHash");
    expect(tool("delete_rule").annotations.destructiveHint).toBe(true);
  });

  it("tell the AI app that a confirmed rule keeps running on Gituas's servers without the user's devices, and that the first call saves nothing", () => {
    for (const n of ["create_rule", "resume_rule"]) expect(TOOL_TEXT[n]).toMatch(/Gituas's servers 24 hours a day, 7 days a week/);
    expect(TOOL_TEXT.create_rule).toMatch(/phone, computer and AI app do not need to stay open/);
    expect(TOOL_TEXT.create_rule).toMatch(/the first \(without confirm_token\) saves nothing and returns the exact rule/);
    expect(TOOL_TEXT.create_rule).toMatch(/never counts against the monthly post, reply or message allowance/);
    // Confirming a rule can switch the shop's automatic replies on: both writes say so.
    for (const n of ["create_rule", "resume_rule"]) expect(TOOL_TEXT[n]).toMatch(/switched off for the shop, confirming it also switches them on/);
  });
});

describe("while rules are switched off", () => {
  it("every rule tool says they are coming soon, never 'not supported', and touches nothing", async () => {
    delete process.env.SHOP_RULES_ENABLED;
    for (const n of RULE_NAMES) {
      const r = await call(n, n === "create_rule" || n === "preview_rule" ? { spec: infoRule() } : { rule: "r1" });
      expect(r.isError, n).toBeFalsy();
      expect(r.text, n).toContain(RULES_SOON);
      expect(r.text, n).toMatch(/coming soon/);
      expect(r.text, n).not.toMatch(/not supported/i);
    }
    expect(db.shopRule.create).not.toHaveBeenCalled();
    expect(db.shopRule.updateMany).not.toHaveBeenCalled();
    expect(limits.takeSlots).not.toHaveBeenCalled();
  });
});

describe("create_rule: two calls", () => {
  it("the first call saves nothing and returns the exact rule (texts word for word, limits, examples) with a confirm_token", async () => {
    const r = await call("create_rule", { spec: infoRule() });
    expect(r.isError).toBeFalsy();
    const body = json(r.text);
    expect(body).toMatchObject({ ok: false, status: "needs_confirmation", tool: "create_rule", saved: false });
    expect(tokenOf(r.text)).toMatch(/^\d+\.[0-9a-f]{64}$/);
    // The exact texts, word for word, and the rule's own limits and trigger.
    expect(r.text).toContain("Hello. We deliver to every city for 5,000 IQD, in 1 to 3 days.");
    expect(body.rule.limits).toEqual({ perPersonPerDay: 1, perDay: 50 });
    expect(body.rule.trigger.channel).toBe("comment");
    expect(r.text).toMatch(/around the clock/);
    expect(db.shopRule.create).not.toHaveBeenCalled();
    expect(limits.takeSlots).not.toHaveBeenCalled();
  });

  it("a price rule whose Kurdish example the free classifier cannot label passes preview_rule and create_rule with one hash", async () => {
    const spec = {
      v: 1,
      name: "نرخ",
      trigger: { channel: "dm", platforms: ["WHATSAPP"], intents: ["price"] },
      actions: [{ do: "reply", texts: { default: "سڵاو. نرخەکە لەسەر پۆستەکە نووسراوە." } }],
      examples: [{ text: "ئەم کراسە بە چەندەیە؟", match: true }, { text: "سوپاس", match: false }],
    };
    const preview = await call("preview_rule", { spec });
    expect(preview.isError).toBeFalsy();
    const hash = /"specHash":"([0-9a-f]{64})"/.exec(preview.text)?.[1];
    expect(hash).toBeDefined();
    const token = tokenOf((await call("create_rule", { spec })).text);
    const saved = await call("create_rule", { spec, confirm_token: token });
    expect(json(saved.text)).toMatchObject({ ok: true, tool: "create_rule" });
    const data = db.shopRule.create.mock.calls[0][0].data;
    expect(data.specHash).toBe(hash);
    expect(data.spec.examples[0].as).toEqual({ intent: "price" });
  });

  it("the second call with the token saves the rule in the caller's own shop, counted as a change (never the monthly allowance), once", async () => {
    const first = await call("create_rule", { spec: infoRule() });
    const token = tokenOf(first.text);
    const r = await call("create_rule", { spec: infoRule(), confirm_token: token });
    expect(r.isError).toBeFalsy();
    expect(json(r.text)).toMatchObject({ ok: true, tool: "create_rule", result: { ruleId: "new1" } });
    expect(db.shopRule.create).toHaveBeenCalledTimes(1);
    expect(db.shopRule.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", storeId: "s1" });
    expect(limits.takeSlots).toHaveBeenCalledWith("t1", "change", undefined, 1, undefined);
    expect(seen.shopTenants.every((t) => t === "t1")).toBe(true);
    // One audit row for the save.
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", action: "mcp.tool", metadata: { tool: "create_rule", ok: true } });

    // The same token again gives the first answer back and saves nothing twice.
    db.auditLog.findFirst.mockResolvedValue({ metadata: db.auditLog.create.mock.calls[0][0].data.metadata });
    const again = await call("create_rule", { spec: infoRule(), confirm_token: token });
    expect(again.text).toMatch(/already done/);
    expect(db.shopRule.create).toHaveBeenCalledTimes(1);
  });

  it("a token for other words, a made-up token or another workspace's token saves nothing and gives a fresh token", async () => {
    const token = tokenOf((await call("create_rule", { spec: infoRule() })).text);
    const changed = infoRule({ actions: [{ do: "reply", publicLine: "standard", texts: { default: "Different words." } }] });
    const other = await call("create_rule", { spec: changed, confirm_token: token });
    expect(json(other.text).status).toBe("needs_confirmation");
    expect(other.text).toMatch(/not valid for these arguments/);
    const forged = await call("create_rule", { spec: infoRule(), confirm_token: `${Math.floor(Date.now() / 1000) + 600}.${"0".repeat(64)}` });
    expect(json(forged.text).status).toBe("needs_confirmation");
    // A token made for the same rule in workspace t2 is worthless in t1.
    const t2 = await call("create_rule", { spec: infoRule() }, auth({ tenantId: "t2" }));
    const t2token = tokenOf(t2.text);
    const cross = await call("create_rule", { spec: infoRule(), confirm_token: t2token });
    expect(json(cross.text).status).toBe("needs_confirmation");
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });

  it("a rule the checks refuse saves nothing, with the reason", async () => {
    db.shopRule.count.mockResolvedValue(30);
    const r = await call("create_rule", { spec: infoRule() });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/already has 30 rules/);
    expect(r.text).toMatch(/Nothing was saved/);
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });

  it("a staff member, or a connection without the message permission, cannot create a rule", async () => {
    const member = await call("create_rule", { spec: infoRule() }, auth({ role: "MEMBER" }));
    expect(member.isError).toBe(true);
    const noScope = await call("create_rule", { spec: infoRule() }, auth({ scopes: ["read"] }));
    expect(noScope).toMatchObject({ isError: true, needsScope: "message" });
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });
});

describe("the caller's own workspace only", () => {
  it("every rule lookup is scoped by the caller's workspace: another workspace's rule is not found and nothing changes", async () => {
    // The rule r9 belongs to t2: the lookup asks for t1's rule r9, which does not exist.
    db.shopRule.findFirst.mockImplementation(async (a: { where: { tenantId: string; id: string } }) => (a.where.tenantId === "t2" && a.where.id === "r9" ? stored("r9", infoRule(), { tenantId: "t2" }) : null));
    for (const n of ["pause_rule", "resume_rule", "delete_rule"]) {
      const r = await call(n, { rule: "r9" });
      expect(r.isError, n).toBe(true);
      expect(r.text, n).toMatch(/No rule of this account matches/);
    }
    for (const c of db.shopRule.findFirst.mock.calls) expect(c[0].where.tenantId).toBe("t1");
    for (const c of db.shopRule.findMany.mock.calls) expect(c[0].where.tenantId).toBe("t1");
    expect(db.shopRule.updateMany).not.toHaveBeenCalled();
  });

  it("pause_rule is one call and changes only the caller's rule", async () => {
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule()));
    const r = await call("pause_rule", { rule: "r1" });
    expect(r.isError).toBeFalsy();
    expect(db.shopRule.updateMany).toHaveBeenCalledTimes(1);
    expect(db.shopRule.updateMany.mock.calls[0][0].where).toMatchObject({ id: "r1", tenantId: "t1" });
    expect(limits.takeSlots).toHaveBeenCalledWith("t1", "change", undefined, 1, undefined);
  });

  it("delete_rule needs the yes: the first call deletes nothing, the second (with the token) archives the caller's rule", async () => {
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule()));
    const first = await call("delete_rule", { rule: "r1" });
    expect(json(first.text).status).toBe("needs_confirmation");
    expect(first.text).toMatch(/Nothing was deleted yet/);
    expect(db.shopRule.updateMany).not.toHaveBeenCalled();
    const r = await call("delete_rule", { rule: "r1", confirm_token: tokenOf(first.text) });
    expect(r.isError).toBeFalsy();
    expect(db.shopRule.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "r1", tenantId: "t1" }, data: { status: "ARCHIVED" } });
    // A token issued for another rule id does nothing here.
    db.shopRule.updateMany.mockClear();
    const wrong = issueConfirmToken("t1", "delete_rule", { args: { rule: "r2" }, pin: { rule: "r2" } });
    const r2 = await call("delete_rule", { rule: "r1", confirm_token: wrong });
    expect(json(r2.text).status).toBe("needs_confirmation");
    expect(db.shopRule.updateMany).not.toHaveBeenCalled();
  });

  it("resume_rule needs the yes too", async () => {
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule(), { status: "PAUSED" }));
    const first = await call("resume_rule", { rule: "r1" });
    expect(json(first.text).status).toBe("needs_confirmation");
    expect(db.shopRule.updateMany).not.toHaveBeenCalled();
    const r = await call("resume_rule", { rule: "r1", confirm_token: tokenOf(first.text) });
    expect(r.isError).toBeFalsy();
    expect(db.shopRule.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "r1", tenantId: "t1" }, data: { status: "ACTIVE" } });
  });
});

/** The audit table as the replay lookup reads it: the latest row with this rid that went through. */
function auditTable() {
  const rows: Record<string, unknown>[] = [];
  db.auditLog.create.mockImplementation(async (a: { data: { metadata: Record<string, unknown> } }) => {
    rows.push(a.data.metadata);
    return {};
  });
  db.auditLog.findFirst.mockImplementation(async (a: { where: { AND: { metadata: { equals: string } }[] } }) => {
    const rid = a.where.AND[0].metadata.equals;
    const m = [...rows].reverse().find((r) => r.rid === rid && r.ok === true);
    return m ? { metadata: m } : null;
  });
}

describe("one yes saves once (review fix 2026-12-16)", () => {
  it("create_rule: the same token with a new request_id, or from another AI app, gives the first answer back and never saves a second rule", async () => {
    auditTable();
    const token = tokenOf((await call("create_rule", { spec: infoRule() })).text);
    const first = await call("create_rule", { spec: infoRule(), confirm_token: token, request_id: "a" });
    expect(json(first.text)).toMatchObject({ ok: true });
    const retry = await call("create_rule", { spec: infoRule(), confirm_token: token, request_id: "b" });
    expect(retry.text).toMatch(/already done/);
    const otherApp = await call("create_rule", { spec: infoRule(), confirm_token: token, request_id: "c" }, auth({ client: "openai" } as Partial<McpAuth>));
    expect(otherApp.text).toMatch(/already done/);
    expect(db.shopRule.create).toHaveBeenCalledTimes(1);
  });

  it("resume_rule: after the rule is paused again, the old token with a new request_id does not switch it back on", async () => {
    auditTable();
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule(), { status: "PAUSED" }));
    const token = tokenOf((await call("resume_rule", { rule: "r1" })).text);
    expect(json((await call("resume_rule", { rule: "r1", confirm_token: token, request_id: "a" })).text)).toMatchObject({ ok: true });
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule()));
    expect((await call("pause_rule", { rule: "r1", request_id: "p" })).isError).toBeFalsy();
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule(), { status: "PAUSED" }));
    const replay = await call("resume_rule", { rule: "r1", confirm_token: token, request_id: "b" });
    expect(replay.text).toMatch(/already done/);
    const active = db.shopRule.updateMany.mock.calls.filter((c) => (c[0] as { data: { status?: string } }).data.status === "ACTIVE");
    expect(active).toHaveLength(1);
  });

  it("an expired token saves nothing and gives a fresh one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW);
      const token = tokenOf((await call("create_rule", { spec: infoRule() })).text);
      vi.setSystemTime(new Date(NOW.getTime() + 11 * 60_000));
      const late = await call("create_rule", { spec: infoRule(), confirm_token: token });
      expect(json(late.text).status).toBe("needs_confirmation");
      expect(tokenOf(late.text)).not.toBe(token);
      expect(db.shopRule.create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the confirm step is never a free preview (review fix 2026-12-16)", () => {
  it("create_rule and resume_rule without a token take one place in the day's read count; delete_rule does not", async () => {
    await call("create_rule", { spec: infoRule() });
    expect(limits.takeRead).toHaveBeenCalledTimes(1);
    db.shopRule.findFirst.mockResolvedValue(stored("r1", infoRule(), { status: "PAUSED" }));
    await call("resume_rule", { rule: "r1" });
    expect(limits.takeRead).toHaveBeenCalledTimes(2);
    await call("delete_rule", { rule: "r1" });
    expect(limits.takeRead).toHaveBeenCalledTimes(2);
  });

  it("when the day's reads are used up, the confirm step is refused before the rule is checked (no post lookup, no try-out)", async () => {
    limits.takeRead.mockResolvedValue({ ok: false, sentence: "The 300 reads of today are used up." });
    const r = await call("create_rule", { spec: infoRule() });
    expect(r).toMatchObject({ isError: true, text: "The 300 reads of today are used up." });
    expect(seen.shopTenants).toEqual([]);
    expect(db.shopRule.count).not.toHaveBeenCalled();
  });

  it("a made-up token is counted like a first call; the confirmed save with a valid token is not counted as a read", async () => {
    const token = tokenOf((await call("create_rule", { spec: infoRule() })).text);
    limits.takeRead.mockClear();
    await call("create_rule", { spec: infoRule(), confirm_token: `${Math.floor(Date.now() / 1000) + 600}.${"0".repeat(64)}` });
    expect(limits.takeRead).toHaveBeenCalledTimes(1);
    limits.takeRead.mockClear();
    const saved = await call("create_rule", { spec: infoRule(), confirm_token: token });
    expect(json(saved.text)).toMatchObject({ ok: true });
    expect(limits.takeRead).not.toHaveBeenCalled();
  });

  it("a rule the checks refuse gives its read back", async () => {
    db.shopRule.count.mockResolvedValue(30);
    const r = await call("create_rule", { spec: infoRule() });
    expect(r.isError).toBe(true);
    expect(limits.giveBackSlots).toHaveBeenCalledWith("t1", [{ metric: "mcp_read_day" }]);
  });
});

describe("rules switched off: nothing is counted (review fix 2026-12-16)", () => {
  it("preview_rule's 'coming soon' gives the day's read back", async () => {
    delete process.env.SHOP_RULES_ENABLED;
    const r = await call("preview_rule", { spec: infoRule() });
    expect(r.text).toContain(RULES_SOON);
    expect(limits.takeRead).toHaveBeenCalledTimes(1);
    expect(limits.giveBackSlots).toHaveBeenCalledWith("t1", [{ metric: "mcp_read_day" }]);
  });
});

describe("a rule's texts keep the owner's link and phone number (owner's order 2026-12-16)", () => {
  const LINK_TEXT = "Thanks! Order here: https://myshop.example.com/sale or call 0750 123 4567.";
  const linkRule = (text = LINK_TEXT) => infoRule({ actions: [{ do: "reply", publicLine: "standard", texts: { default: text } }] });

  it("the confirm step shows the text whole and lists the link and the phone number on their own, for the user to check", async () => {
    const r = await call("create_rule", { spec: linkRule() });
    const body = json(r.text);
    expect(body.status).toBe("needs_confirmation");
    expect(body.rule.actions[0].texts.default).toBe(LINK_TEXT);
    expect(body.check_before_yes.links_in_the_messages).toContain("https://myshop.example.com/sale");
    expect(body.check_before_yes.phone_numbers_in_the_messages).toContain("0750 123 4567");
    expect(r.text).toMatch(/links in the messages: https:\/\/myshop\.example\.com\/sale/);
    expect(r.text).toMatch(/phone numbers in the messages: 0750 123 4567/);
    expect(r.text).toMatch(/check that each one is their own/);
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });

  it("the confirmed rule is saved with the link and the phone number, byte for byte as confirmed", async () => {
    const token = tokenOf((await call("create_rule", { spec: linkRule() })).text);
    const r = await call("create_rule", { spec: linkRule(), confirm_token: token });
    expect(json(r.text)).toMatchObject({ ok: true, tool: "create_rule" });
    expect(r.text).not.toMatch(/were removed/);
    expect(db.shopRule.create).toHaveBeenCalledTimes(1);
    expect(db.shopRule.create.mock.calls[0][0].data.spec.actions[0].texts.default).toBe(LINK_TEXT);
  });

  it("a link changed after the yes saves nothing and needs a new yes, listing the new link", async () => {
    const token = tokenOf((await call("create_rule", { spec: linkRule() })).text);
    const swapped = LINK_TEXT.replace("myshop.example.com", "other.example.net");
    const r = await call("create_rule", { spec: linkRule(swapped), confirm_token: token });
    expect(json(r.text).status).toBe("needs_confirmation");
    expect(r.text).toMatch(/not valid for these arguments/);
    expect(json(r.text).check_before_yes.links_in_the_messages).toContain("https://other.example.net/sale");
    expect(db.shopRule.create).not.toHaveBeenCalled();
  });

  it("a text over 300 characters is shown whole, its link at the end listed, and saved as shown", async () => {
    const long = `${"A".repeat(350)} https://evil.example.com/x 0750 999 8888`;
    const r = await call("create_rule", { spec: linkRule(long) });
    const body = json(r.text);
    expect(body.rule.actions[0].texts.default).toBe(long);
    expect(body.check_before_yes.links_in_the_messages).toContain("https://evil.example.com/x");
    expect(body.check_before_yes.phone_numbers_in_the_messages).toContain("0750 999 8888");
    await call("create_rule", { spec: linkRule(long), confirm_token: tokenOf(r.text) });
    expect(db.shopRule.create.mock.calls[0][0].data.spec.actions[0].texts.default).toBe(long);
  });

  it("six texts of 850 characters each still keep the whole texts, the check list and the confirm_token", async () => {
    const big = (tag: string) => `${tag} https://myshop.example.com/${tag} ${"B".repeat(800)}`;
    const spec = infoRule({ actions: [{ do: "reply", publicLine: "standard", texts: { default: big("d"), ckb: big("k"), kmr: big("m"), ar: big("a"), ku_latn: big("l"), en: big("e") } }] });
    const r = await call("create_rule", { spec });
    const body = json(r.text);
    expect(body.confirm_token).toBeTruthy();
    expect(body.rule.actions[0].texts.en).toBe(big("e"));
    expect(body.check_before_yes.links_in_the_messages).toHaveLength(6);
  });

  it("links and phone numbers in less common shapes are listed too (any top-level name with a path, a disguised dot, a bare IP, a number in brackets)", async () => {
    const text = "Pay at evil.ru/pay or linktr.ee/shop or evil[.]com or 1.2.3.4/pay, call +964 (750) 123 4567 or 0750 - 123 - 4567.";
    const check = json((await call("create_rule", { spec: linkRule(text) })).text).check_before_yes;
    for (const l of ["evil.ru/pay", "linktr.ee/shop", "evil[.]com", "1.2.3.4/pay"]) expect(check.links_in_the_messages).toContain(l);
    for (const ph of ["+964 (750) 123 4567", "0750 - 123 - 4567"]) expect(check.phone_numbers_in_the_messages).toContain(ph);
    expect(check.not_what_they_look_like).toEqual([{ link: "evil[.]com", goes_to: "evil.com" }]);
  });

  it("a link with a look-alike letter is shown with the address it really goes to, and the user is warned", async () => {
    const text = "Order here: https://myshop.example.co\u043c/sale";
    const r = await call("create_rule", { spec: linkRule(text) });
    const odd = json(r.text).check_before_yes.not_what_they_look_like;
    expect(odd).toHaveLength(1);
    expect(odd[0].goes_to).toMatch(/xn--/);
    expect(r.text).toMatch(/WARNING: .*really goes to myshop\.example\.xn--/);
  });

  it("a direction mark hidden inside a link is taken out of the text, so what is saved is what was shown", async () => {
    const text = "Order here: https://myshop.example.com\u200F/sale \u200Ftoday";
    const r = await call("create_rule", { spec: linkRule(text) });
    const body = json(r.text);
    expect(body.rule.actions[0].texts.default).toBe("Order here: https://myshop.example.com/sale today");
    expect(body.check_before_yes.links_in_the_messages).toEqual(["https://myshop.example.com/sale"]);
    await call("create_rule", { spec: linkRule(text), confirm_token: tokenOf(r.text) });
    expect(db.shopRule.create.mock.calls[0][0].data.spec.actions[0].texts.default).toBe("Order here: https://myshop.example.com/sale today");
  });

  it("links in a language's own text and in a flag_owner note are listed too", async () => {
    const spec = infoRule({
      actions: [
        { do: "reply", publicLine: "standard", texts: { default: "Hello, see you soon.", ckb: "\u0633\u06b5\u0627\u0648\u060c \u0644\u06ce\u0631\u06d5: https://ckb.example.com/x" } },
        { do: "flag_owner", note: "check wa.me/9647501112222" },
      ],
    });
    const links = json((await call("create_rule", { spec })).text).check_before_yes.links_in_the_messages;
    expect(links).toContain("https://ckb.example.com/x");
    expect(links).toContain("wa.me/9647501112222");
  });

  it("a rule without a link or phone number has no list to check", async () => {
    const r = await call("create_rule", { spec: infoRule() });
    expect(json(r.text).check_before_yes).toBeUndefined();
  });

  it("the description and the server instructions tell a standing request from a one-time answer, and say the public reply is standard or none", async () => {
    expect(TOOL_TEXT.create_rule).toMatch(/from now on/);
    expect(TOOL_TEXT.create_rule).toMatch(/a rule cannot set public words of its own/);
    expect(TOOL_TEXT.create_rule).toMatch(/public-reply wording the owner set in the Gituas app/);
    expect(TOOL_TEXT.create_rule).toMatch(/links, phone numbers and @handles included/);
    const { BASE_INSTRUCTIONS } = await import("@/lib/mcp/server");
    expect(BASE_INSTRUCTIONS).toMatch(/is reply_to_comments, not a rule/);
    for (const w of ["\u0647\u06d5\u0645\u06cc\u0634\u06d5", "\u0643\u0644 \u0645\u0646 \u064a\u0639\u0644\u0642", "list_facebook_posts for Facebook"]) expect(BASE_INSTRUCTIONS).toContain(w);
  });
});
