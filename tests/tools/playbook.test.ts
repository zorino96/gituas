import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shop playbook tools in the chat and over /mcp: hidden while PLAYBOOK_ENABLED is off, worded from fixed codes, and the reset goes
// through resetPlaybook for the shop the other shop tools would pick.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

const h = vi.hoisted(() => ({
  load: vi.fn(),
  reset: vi.fn(),
  shopFor: vi.fn(),
  storeFind: vi.fn(),
  audit: [] as { data: { action: string; metadata: Record<string, unknown> } }[],
}));
vi.mock("@/lib/db", () => ({
  db: {
    store: { findFirst: h.storeFind, findMany: async () => [] },
    tenant: { findUnique: async () => ({ whatsappNumber: null }) },
    auditLog: { create: async (a: (typeof h.audit)[number]) => void h.audit.push(a), findFirst: async () => null },
    usage: { upsert: async () => ({ count: 1 }), updateMany: async () => ({ count: 1 }), findMany: async () => [] },
  },
}));
vi.mock("@/lib/shop/playbook/store", () => ({ loadPlaybook: h.load, resetPlaybook: h.reset }));
vi.mock("@/lib/chat/tools/writes-common", async (real) => ({ ...(await real<typeof import("@/lib/chat/tools/writes-common")>()), shopFor: h.shopFor }));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { toolsFor as chatToolsFor } from "@/lib/chat/registry";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { isWriteTool, type ReadTool, type ToolCtx, type WriteTool } from "@/lib/chat/types";
import type { McpAuth } from "@/lib/mcp/auth";
import { buildServer, toolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { playbookTools } from "@/lib/mcp/tools/playbook";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";

const NAMES = ["get_shop_playbook", "reset_shop_playbook"];
const get = ALL_TOOLS.find((t) => t.name === "get_shop_playbook") as ReadTool;
const reset = ALL_TOOLS.find((t) => t.name === "reset_shop_playbook") as WriteTool;
const ctx = (lang: "ckb" | "ar" | "en" = "en") => ({ tenantId: "t1", userId: "u", role: "OWNER", kind: "shop", lang, threadId: "th", attachments: [], review: true, deadline: Date.now() + 50_000 }) as ToolCtx;
const DATA = { v: 1, questions: ["price"], styles: ["ask_city"], tips: ["add_photos"], peakHours: [9, 21], stats: { messages: 30, orderChats: 6 } };

const auth = (over: Partial<McpAuth> = {}): McpAuth => ({ kind: "key", id: "i", userId: "u", tenantId: "t1", scopes: ["read", "post", "reply", "message"], role: "OWNER", ...over }) as McpAuth;
const run = (name: string, a = auth()) => playbookTools.find((t) => t.name === name)!.run({}, { auth: a });

async function listed(a: McpAuth) {
  const server = buildServer(a);
  const [x, y] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "scan", version: "1" });
  await Promise.all([server.connect(y), c.connect(x)]);
  return (await c.listTools()).tools.map((t) => t.name);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PLAYBOOK_ENABLED", "1");
  vi.stubEnv("TELEGRAM_ENABLED", "");
  h.audit.length = 0;
  h.shopFor.mockResolvedValue({ store: { id: "s1" }, shopName: "Shop", shopCount: 1, conns: {} });
  h.storeFind.mockResolvedValue({ aiReplies: true });
  h.load.mockResolvedValue({ data: DATA, source: "rules", basedOn: 30, generatedAt: new Date("2026-12-20T10:00:00Z"), resetAt: null });
  h.reset.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("the chat tools", () => {
  const offered = (role: "OWNER" | "MEMBER") => chatToolsFor(ALL_TOOLS, "shop", role).map((t) => t.name);

  it("are offered to the owner only while the flag is on, and never to staff", () => {
    for (const n of NAMES) expect(offered("OWNER")).toContain(n);
    for (const n of NAMES) expect(offered("MEMBER")).not.toContain(n);
    vi.stubEnv("PLAYBOOK_ENABLED", "");
    for (const n of NAMES) expect(offered("OWNER")).not.toContain(n);
  });

  it("are a read and a low-risk write the role must be able to configure", () => {
    expect([get.risk, get.permission]).toEqual(["read", "configure"]);
    expect(isWriteTool(reset) && [reset.risk, reset.permission]).toEqual(["low", "configure"]);
  });

  it("words the playbook of the current shop in the owner's language", async () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const r = await get.run(ctx(lang), {});
      const w = PLAYBOOK_WORDS[lang];
      expect(r.data).toMatchObject({ available: true, buyersAskMost: [w.questions.price], replyHabits: [w.styles.ask_city], busiestHours: ["09:00", "21:00"], tips: [w.tips.add_photos], basedOnMessages: 30 });
      expect(r.view?.map((b) => (b.kind === "list" ? b.title : b.kind))).toEqual([w.questionsTitle, w.stylesTitle, w.peakHoursTitle, w.tipsTitle, "note"]);
    }
    expect(h.load).toHaveBeenCalledWith("t1", "s1");
  });

  it("says why there is nothing yet: not enough chats, or smart replies off", async () => {
    h.load.mockResolvedValue(null);
    expect((await get.run(ctx(), {})).data).toMatchObject({ available: false, note: PLAYBOOK_WORDS.en.notEnough });
    h.storeFind.mockResolvedValue({ aiReplies: false });
    expect((await get.run(ctx(), {})).data).toMatchObject({ available: false, note: PLAYBOOK_WORDS.en.smartOff });
  });

  it("resets the current shop, after a card that changes nothing", async () => {
    const card = await reset.card(ctx(), {});
    expect(card.title).toBe(PLAYBOOK_WORDS.en.title);
    expect(h.reset).not.toHaveBeenCalled();
    expect(await reset.execute(ctx(), {})).toEqual({ ok: true, text: PLAYBOOK_WORDS.en.resetDone });
    expect(h.reset).toHaveBeenCalledWith("t1", "s1");
    h.reset.mockResolvedValue(false);
    expect((await reset.execute(ctx(), {})).ok).toBe(false);
  });

  it("does nothing while the flag is off", async () => {
    vi.stubEnv("PLAYBOOK_ENABLED", "");
    expect((await get.run(ctx(), {})).data).toMatchObject({ available: false });
    await expect(reset.card(ctx(), {})).rejects.toThrow(/not switched on/);
    await expect(reset.execute(ctx(), {})).rejects.toThrow(/not switched on/);
    expect(h.shopFor).not.toHaveBeenCalled();
    expect(h.load).not.toHaveBeenCalled();
  });
});

describe("over /mcp", () => {
  it("is a separate list, not part of mcpTools", () => {
    expect(playbookTools.map((t) => t.name)).toEqual(NAMES);
    for (const n of NAMES) expect(mcpTools.some((t) => t.name === n)).toBe(false);
  });

  it("flag off: tools/list is exactly mcpTools", async () => {
    vi.stubEnv("PLAYBOOK_ENABLED", "");
    expect(await listed(auth())).toEqual(mcpTools.map((t) => t.name));
  });

  it("flag on: the two tools are appended, and staff or a read-only grant see less", async () => {
    expect(await listed(auth())).toEqual([...mcpTools.map((t) => t.name), ...NAMES]);
    expect(toolsFor(auth({ role: "MEMBER" })).some((t) => NAMES.includes(t.name))).toBe(false);
    expect(toolsFor(auth({ scopes: ["read"] })).map((t) => t.name).filter((n) => NAMES.includes(n))).toEqual(["get_shop_playbook"]);
  });

  it("reads through the chat tool", async () => {
    const r = await run("get_shop_playbook");
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain(PLAYBOOK_WORDS.en.questions.price);
  });

  it("resets through perform: audited, and refused without the scope", async () => {
    const no = await run("reset_shop_playbook", auth({ scopes: ["read"] }));
    expect(no.needsScope).toBe("message");
    expect(h.reset).not.toHaveBeenCalled();
    const ok = await run("reset_shop_playbook");
    expect(ok.isError).toBeUndefined();
    expect(ok.text).toContain(PLAYBOOK_WORDS.en.resetDone);
    expect(h.reset).toHaveBeenCalledWith("t1", "s1");
    expect(h.audit.some((a) => a.data.action === "mcp.tool" && a.data.metadata.tool === "reset_shop_playbook" && a.data.metadata.ok === true)).toBe(true);
  });
});
