import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Owner alert tools (PLAN-3): off by default (every list byte-identical), three tools when TELEGRAM_OWNER_ALERTS=1 was set at start, in the chat and on /mcp.
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  updates: [] as unknown[],
  audit: [] as { data: { action: string; metadata: Record<string, unknown> } }[],
}));
const db = vi.hoisted(() => ({
  store: {
    findFirst: vi.fn(async () => ({ ...h.row })),
    findUnique: vi.fn(async () => ({ ...h.row })),
    update: vi.fn(async (a: { data: Row }) => {
      h.updates.push(a.data);
      Object.assign(h.row, a.data);
      return h.row;
    }),
    updateMany: vi.fn(async (a: { data: Row }) => {
      h.updates.push(a.data);
      Object.assign(h.row, a.data);
      return { count: 1 };
    }),
    findMany: vi.fn(async () => []),
  },
  auditLog: { create: vi.fn(async (a: (typeof h.audit)[number]) => void h.audit.push(a)) },
  usage: { upsert: vi.fn(async () => ({ count: 1 })), updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []) },
  tenant: { findUnique: vi.fn(async () => ({ whatsappNumber: null })) },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/telegram/health", () => ({ checkBot: async () => ({ state: "ok", pendingUpdates: 0, allowedUpdatesOk: true, lastError: null, username: "shop_bot" }) }));
vi.mock("@/lib/telegram/channels", () => ({ listChannels: async () => [{ id: "c1", title: "Shop", username: null, chatId: "-100", kind: "channel", canPost: true, autopost: false, members: 5 }] }));

import type { McpAuth } from "@/lib/mcp/auth";
import type { ReadTool, ToolCtx, WriteTool } from "@/lib/chat/types";

const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({
  tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 30_000, ...over,
});
const auth = (over: Partial<McpAuth> = {}): McpAuth => ({ kind: "key", id: "i", userId: "u", tenantId: "t1", scopes: ["read", "post", "reply", "message"], role: "OWNER", ...over }) as McpAuth;
vi.setConfig({ testTimeout: 30_000 }); // each case loads the tool modules afresh
const NAMES = ["get_telegram_owner_alerts", "set_telegram_owner_alerts", "get_telegram_owner_link"];

async function load(flag: "1" | "") {
  vi.resetModules();
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_OWNER_ALERTS", flag);
  const index = await import("@/lib/chat/tools/more-tg-index");
  const registry = await import("@/lib/chat/registry");
  const all = await import("@/lib/chat/tools");
  const mcp = await import("@/lib/mcp/tools/telegram");
  return { index, registry, all, mcp };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.updates = [];
  h.audit.length = 0;
  h.row = { id: "s1", tenantId: "t1", tgBotId: "42", tgBotUsername: "shop_bot", tgOwnerChatId: null, tgOwnerAlerts: null, tgOwnerLinkHash: null, tgOwnerLinkExp: null, tgOwnerLinkedAt: null };
});
afterEach(() => vi.unstubAllEnvs());

describe("flag off", () => {
  it("adds no tool anywhere: 37 chat tools, no /mcp twin, the names are not offered", async () => {
    const { index, registry, all, mcp } = await load("");
    expect(index.TELEGRAM_TOOL_NAMES.size).toBe(37);
    for (const n of NAMES) {
      expect(index.TELEGRAM_TOOL_NAMES.has(n), n).toBe(false);
      expect(mcp.telegramTools.some((t) => t.name === n), n).toBe(false);
      expect(registry.toolsFor(all.ALL_TOOLS, "shop", "OWNER", { telegram: true }).some((t) => t.name === n), n).toBe(false);
    }
  });
});

describe("flag on", () => {
  it("lists three more chat tools, to a workspace with a bot only", async () => {
    const { index, registry, all } = await load("1");
    expect(index.TELEGRAM_TOOL_NAMES.size).toBe(40);
    const full = registry.toolsFor(all.ALL_TOOLS, "shop", "OWNER", { telegram: "full" }).map((t) => t.name);
    const base = registry.toolsFor(all.ALL_TOOLS, "shop", "OWNER", { telegram: "base" }).map((t) => t.name);
    for (const n of NAMES) {
      expect(full, n).toContain(n);
      expect(base, n).not.toContain(n);
    }
  });

  it("adds the three to /mcp with honest annotations, the read in the local list, strict schemas, facts only", async () => {
    const { mcp, all } = await load("1");
    const { isPlatformRead } = await import("@/lib/mcp/tools/read-fence");
    const by = new Map(mcp.telegramTools.map((t) => [t.name, t]));
    for (const n of NAMES) expect(by.has(n), n).toBe(true);
    expect(isPlatformRead(by.get("get_telegram_owner_alerts")!)).toBe(false);
    expect(by.get("get_telegram_owner_alerts")!.annotations.readOnlyHint).toBe(true);
    expect(by.get("set_telegram_owner_alerts")!.annotations.destructiveHint).toBe(true);
    expect(by.get("get_telegram_owner_link")!.annotations.readOnlyHint).toBe(false);
    expect(by.get("get_telegram_owner_link")!.annotations.destructiveHint).toBe(false);
    for (const n of NAMES) {
      const chat = all.ALL_TOOLS.find((t) => t.name === n)!;
      const json = z.toJSONSchema(chat.schema, { io: "input" }) as { additionalProperties?: boolean };
      expect(json.additionalProperties, n).toBe(false);
      const d = by.get(n)!.description;
      expect(d.length).toBeGreaterThan(40);
      expect(d).not.toMatch(/\byou(rs?|rself)?\b/i);
      for (const other of NAMES.filter((x) => x !== n)) expect(d).not.toContain(other);
    }
  });

  it("set_telegram_owner_alerts refuses a call with no key, and unlink mixed with a switch", async () => {
    const { all } = await load("1");
    const set = all.ALL_TOOLS.find((t) => t.name === "set_telegram_owner_alerts") as WriteTool;
    await expect(set.card(ctx(), set.schema.parse({}))).rejects.toThrow(/at least one/i);
    await expect(set.card(ctx(), set.schema.parse({ unlink: true, order: false }))).rejects.toThrow(/combined/i);
    expect(set.schema.safeParse({ nonsense: true }).success).toBe(false);
    expect(set.schema.safeParse({ unlink: false }).success).toBe(false);
  });

  it("set_telegram_owner_alerts switches one kind, then unlinks, and audits without any chat id", async () => {
    const { all } = await load("1");
    const set = all.ALL_TOOLS.find((t) => t.name === "set_telegram_owner_alerts") as WriteTool;
    h.row.tgOwnerChatId = "555";
    const c = await set.card(ctx(), set.schema.parse({ order: false }));
    expect(c.lines[0].value).toBe("Off");
    expect((await set.execute(ctx(), set.schema.parse({ order: false }))).ok).toBe(true);
    expect(h.row.tgOwnerAlerts).toEqual({ needs_you: true, order: false, fault: true, plan: true });
    expect((await set.execute(ctx(), set.schema.parse({ unlink: true }))).ok).toBe(true);
    expect(h.row.tgOwnerChatId).toBeNull();
    expect(h.audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(h.audit)).not.toContain("555");
  });

  it("get_telegram_owner_alerts never returns the chat id", async () => {
    const { all } = await load("1");
    const read = all.ALL_TOOLS.find((t) => t.name === "get_telegram_owner_alerts") as ReadTool;
    h.row.tgOwnerChatId = "987654321";
    h.row.tgOwnerLinkedAt = new Date("2026-12-20T10:00:00Z");
    const r = await read.run(ctx(), {});
    expect(JSON.stringify(r)).not.toContain("987654321");
    expect(r.data).toMatchObject({ linked: true, linked_since: "2026-12-20", bot: "@shop_bot", switches: { needs_you: true } });
  });

  it("get_telegram_owner_link returns the link and the minutes; the row keeps only the hash; the audit has no link", async () => {
    const { all } = await load("1");
    const link = all.ALL_TOOLS.find((t) => t.name === "get_telegram_owner_link") as ReadTool;
    const r = await link.run(ctx(), {});
    const d = r.data as { link: string; expires_in_minutes: number };
    expect(d.link).toMatch(/^https:\/\/t\.me\/shop_bot\?start=own_/);
    expect(d.expires_in_minutes).toBe(15);
    const code = d.link.split("own_")[1];
    expect(typeof h.row.tgOwnerLinkHash).toBe("string");
    expect(h.row.tgOwnerLinkHash).not.toBe(code);
    expect(JSON.stringify(h.updates)).not.toContain(code);
    expect(JSON.stringify(h.audit)).not.toContain(code);
  });

  it("a member (staff) cannot use the two that change anything or make a link", async () => {
    const { registry, all } = await load("1");
    const member = registry.toolsFor(all.ALL_TOOLS, "shop", "MEMBER", { telegram: "full" }).map((t) => t.name);
    expect(member).not.toContain("set_telegram_owner_alerts");
    expect(member).not.toContain("get_telegram_owner_link");
  });

  it("a tool called after the switch went off answers that it is not available, and touches nothing", async () => {
    const { all } = await load("1");
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
    const link = all.ALL_TOOLS.find((t) => t.name === "get_telegram_owner_link") as ReadTool;
    const r = await link.run(ctx(), {});
    expect(r.note).toMatch(/not available/i);
    expect(db.store.findFirst).not.toHaveBeenCalled();
    expect(h.updates).toEqual([]);
  });

  it("over /mcp: the link tool answers an owner with the link and a staff role with a refusal", async () => {
    const { mcp } = await load("1");
    const face = mcp.telegramTools.find((t) => t.name === "get_telegram_owner_link")!;
    const ok = await face.run({}, { auth: auth() });
    expect(ok.isError).toBeFalsy();
    expect(ok.text).toContain("https://t.me/shop_bot?start=own_");
    const no = await face.run({}, { auth: auth({ role: "MEMBER" }) });
    expect(no.isError).toBe(true);
    expect(no.text).not.toContain("start=own_");
  });


  it("telegram_status and the test part of the guide mention owner alerts only while the chat is not linked", async () => {
    const { all } = await load("1");
    const status = all.ALL_TOOLS.find((t) => t.name === "telegram_status") as ReadTool;
    const guide = all.ALL_TOOLS.find((t) => t.name === "get_telegram_guide") as ReadTool;
    const a = await status.run(ctx(), {});
    expect(a.note).toMatch(/Refresh/);
    expect((a.data as { owner_alerts: { linked: boolean } }).owner_alerts.linked).toBe(false);
    expect(JSON.stringify((await guide.run(ctx(), { part: "test" })).data)).toContain("owner_alerts");
    expect(JSON.stringify((await guide.run(ctx(), { part: "create" })).data)).not.toContain("owner_alerts");
    h.row.tgOwnerChatId = "555";
    const b = await status.run(ctx(), {});
    expect(b.note).not.toMatch(/Refresh/);
    expect((b.data as { owner_alerts: { linked: boolean } }).owner_alerts.linked).toBe(true);
    expect(JSON.stringify(await guide.run(ctx(), { part: "test" }))).not.toContain("owner_alerts");
  });
});

describe("flag off: results are untouched", () => {
  it("telegram_status and the guide carry no owner alerts text and make no extra read", async () => {
    const { all } = await load("");
    const status = all.ALL_TOOLS.find((t) => t.name === "telegram_status") as ReadTool;
    const guide = all.ALL_TOOLS.find((t) => t.name === "get_telegram_guide") as ReadTool;
    const a = await status.run(ctx(), {});
    expect(JSON.stringify(a)).not.toMatch(/owner_alerts|Refresh|get_telegram_owner_link/);
    expect(JSON.stringify(await guide.run(ctx(), { part: "test" }))).not.toContain("owner_alerts");
  });
});
