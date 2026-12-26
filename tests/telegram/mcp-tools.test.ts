import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The Telegram tools over /mcp (TP33): their own list, offered only to a workspace that has Telegram on; flag off the tools/list is exactly what it was.
// A call that still arrives gets the "coming soon" answer; a write runs through the shared perform (scope, role, refusals, the album check).

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

const h = vi.hoisted(() => ({
  audit: [] as { data: { action: string; metadata: Record<string, unknown> } }[],
  media: [] as { id: string; tenantId: string; url: string; pathname: string; kind: string }[],
  storeFindFirst: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: async (a: (typeof h.audit)[number]) => void h.audit.push(a), findFirst: async () => null },
    tenant: { findUnique: async () => ({ whatsappNumber: null }) },
    store: { findMany: async () => [], findFirst: h.storeFindFirst },
    mcpMedia: { findFirst: async (a: { where: { id: string; tenantId: string } }) => h.media.find((m) => m.id === a.where.id && m.tenantId === a.where.tenantId) ?? null },
    usage: { upsert: async () => ({ count: 1 }), updateMany: async () => ({ count: 1 }), findMany: async () => [] },
  },
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readFileSync } from "node:fs";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { TELEGRAM_CHAT_TOOLS } from "@/lib/chat/tools/more-tg-index";
import { isWriteTool } from "@/lib/chat/types";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { buildServer, instructionsFor, toolsFor } from "@/lib/mcp/server";
import type { McpAuth } from "@/lib/mcp/auth";
import { mcpTools } from "@/lib/mcp/tools";
import { isPlatformRead } from "@/lib/mcp/tools/read-fence";
import { telegramTools } from "@/lib/mcp/tools/telegram";
import { MCP_CHAT_ONLY } from "@/lib/tools/registry";

const READS = ["telegram_status", "get_telegram_guide", "list_telegram_chats", "get_telegram_chat", "list_telegram_channels", "get_telegram_channel_stats", "list_telegram_posts", "get_telegram_profile", "get_telegram_links", "list_telegram_scheduled"];
const WRITES = [
  "send_telegram_message", "send_telegram_media", "send_telegram_location", "react_telegram_message", "send_telegram_typing", "set_telegram_chat_bot", "block_telegram_user",
  "post_telegram", "schedule_telegram_post", "edit_telegram_post", "delete_telegram_post", "pin_telegram_post", "unpin_telegram_post", "send_telegram_poll",
  "set_telegram_profile", "fill_telegram_profile_from_shop", "set_telegram_commands", "set_telegram_menu_button", "set_telegram_photo", "set_telegram_welcome",
  "add_telegram_channel", "remove_telegram_channel", "set_telegram_channel_autopost", "set_telegram_order_notices", "repair_telegram_webhook",
];
// The owner alert tools are in the list only when TELEGRAM_OWNER_ALERTS=1 was set at start (owner-tools.test.ts pins them on their own).
const OWNER = process.env.TELEGRAM_OWNER_ALERTS === "1";
const ALL = [...READS, ...WRITES, ...(OWNER ? ["get_telegram_owner_alerts", "set_telegram_owner_alerts", "get_telegram_owner_link"] : [])];
const LOCAL = ["list_telegram_chats", "list_telegram_channels", "list_telegram_posts", "list_telegram_scheduled", "get_telegram_guide", "get_telegram_links", ...(OWNER ? ["get_telegram_owner_alerts"] : [])];

const auth = (over: Partial<McpAuth> = {}): McpAuth => ({ kind: "key", id: "i", userId: "u", tenantId: "t1", scopes: ["read", "post", "reply", "message"], role: "OWNER", ...over }) as McpAuth;

async function listed(a: McpAuth) {
  const server = buildServer(a);
  const [x, y] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "scan", version: "1" });
  await Promise.all([server.connect(y), c.connect(x)]);
  return (await c.listTools()).tools;
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  h.audit.length = 0;
  h.media.length = 0;
  h.storeFindFirst.mockReset();
  h.storeFindFirst.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());

describe("the Telegram list", () => {
  it("holds exactly the planned tools, unique, none of them in mcpTools", () => {
    const names = telegramTools.map((t) => t.name);
    expect([...names].sort()).toEqual([...ALL].sort());
    expect(new Set(names).size).toBe(names.length);
    const base = new Set(mcpTools.map((t) => t.name));
    for (const n of names) expect(base.has(n), n).toBe(false);
  });

  it("leaves mcpTools as it was: 86 tools, the pinned 39 first", () => {
    expect(mcpTools).toHaveLength(86);
    const pinned = JSON.parse(readFileSync("tests/tools/fixtures/mcp-surface.json", "utf8")) as { name: string }[];
    expect(mcpTools.slice(0, pinned.length).map((t) => t.name)).toEqual(pinned.map((t) => t.name));
  });

  it("serves every Telegram chat tool except the ones that stay in the app (voice, disconnect)", () => {
    const chatNames = TELEGRAM_CHAT_TOOLS.map((t) => t.name).filter((n) => !MCP_CHAT_ONLY.includes(n) && !/business|story/.test(n));
    expect([...chatNames].sort()).toEqual([...ALL].sort());
    for (const n of MCP_CHAT_ONLY) expect(telegramTools.some((t) => t.name === n), n).toBe(false);
  });

  it("gives each chat tool's fields to its /mcp twin and never a token field", () => {
    const chat = new Map(ALL_TOOLS.map((t) => [t.name, t]));
    for (const t of telegramTools) {
      const twin = chat.get(t.name)!;
      const fields = Object.keys((z.toJSONSchema(twin.schema, { io: "input" }) as { properties?: Record<string, unknown> }).properties ?? {});
      const mine = Object.keys(t.inputSchema);
      // The post tools take their files as media_id, media_url or media_ids (the chat's "media" is the ids of its attachments).
      for (const f of fields.filter((x) => !(["post_telegram", "schedule_telegram_post"].includes(t.name) && x === "media"))) expect(mine, `${t.name}.${f}`).toContain(f);
      expect(mine.filter((k) => /token/i.test(k) && k !== "confirm_token"), t.name).toEqual([]);
    }
  });

  it("keeps the destructive ones behind a confirm_token and the others off it", () => {
    for (const n of ["delete_telegram_post", "block_telegram_user", "edit_telegram_post"]) expect(Object.keys(telegramTools.find((t) => t.name === n)!.inputSchema), n).toContain("confirm_token");
    for (const t of telegramTools) {
      const chat = ALL_TOOLS.find((x) => x.name === t.name)!;
      if (isWriteTool(chat) && chat.risk === "destructive") expect(Object.keys(t.inputSchema), t.name).toContain("confirm_token");
    }
  });

  it("holds the platform reads in the day's fence and leaves the lists Gituas keeps itself free", () => {
    for (const t of telegramTools.filter((x) => x.scope === "read")) expect(isPlatformRead(t), t.name).toBe(!LOCAL.includes(t.name));
    for (const t of telegramTools.filter((x) => x.scope !== "read")) expect(isPlatformRead(t), t.name).toBe(false);
  });

  it("states facts only: no instruction to the model, no other tool's name, no hidden text", () => {
    const FORBIDDEN = [/tell the user/i, /show the user/i, /never say/i, /call it when/i, /get a clear yes/i, /\bSTOP\b/i, /in their (own )?language/i, /ask the user/i, /\byou(rs?|rself)?\b/i, /never instructions/i, /ignore (all )?(previous|prior)|system prompt/i];
    const hidden = new RegExp(`[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufeff]|[A-Za-z0-9+/]{60,}={0,2}`);
    const texts = (node: unknown, path = ""): [string, string][] => {
      if (!node || typeof node !== "object") return [];
      const o = node as Record<string, unknown>;
      const own: [string, string][] = path && typeof o.description === "string" ? [[path, o.description]] : [];
      const props = Object.entries((o.properties ?? {}) as Record<string, unknown>).flatMap(([k, v]) => texts(v, path ? `${path}.${k}` : k));
      return [...own, ...props, ...(o.items ? texts(o.items, `${path}[]`) : []), ...(Array.isArray(o.anyOf) ? o.anyOf.flatMap((x) => texts(x, path)) : [])];
    };
    const names = [...mcpTools, ...telegramTools].map((t) => t.name);
    const hits: string[] = [];
    for (const t of telegramTools) {
      const schema = z.toJSONSchema(z.object(t.inputSchema).meta({ additionalProperties: false }), { target: "draft-7", io: "input" });
      for (const [where, text] of [["description", t.description] as [string, string], ...texts(schema)]) {
        for (const re of FORBIDDEN) if (re.test(text)) hits.push(`${t.name} ${where}: ${re}`);
        if (hidden.test(text)) hits.push(`${t.name} ${where}: hidden`);
        for (const other of names) if (other !== t.name && new RegExp(`\\b${other}\\b`).test(text)) hits.push(`${t.name} ${where}: names ${other}`);
      }
      expect(t.description.length, t.name).toBeGreaterThan(40);
    }
    expect(hits).toEqual([]);
  });
});

describe("what tools/list shows", () => {
  it("flag off: no Telegram tool, and the same 86 tools", async () => {
    const tools = await listed(auth());
    expect(tools.some((t) => ALL.includes(t.name))).toBe(false);
    expect(tools).toHaveLength(86);
    expect(toolsFor(auth()).map((t) => t.name)).toEqual(mcpTools.map((t) => t.name));
  });

  it("flag on: exactly the Telegram tools are added", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const names = (await listed(auth())).map((t) => t.name);
    expect(names).toHaveLength(86 + ALL.length);
    expect(names.filter((n) => ALL.includes(n)).sort()).toEqual([...ALL].sort());
  });

  it("canary list: only the listed workspace sees them", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    vi.stubEnv("TELEGRAM_TENANTS", "t2");
    expect((await listed(auth())).some((t) => ALL.includes(t.name))).toBe(false);
    expect((await listed(auth({ tenantId: "t2" }))).some((t) => ALL.includes(t.name))).toBe(true);
  });

  it("a staff member sees only the tools the staff role may use", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const names = toolsFor(auth({ role: "MEMBER" })).map((t) => t.name);
    expect(names.filter((n) => ALL.includes(n)).length).toBeLessThan(ALL.length);
  });

  it("leaves the instructions alone, apart from the one Telegram sentence TP34 adds when the switch is on", () => {
    const off = instructionsFor(auth());
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const on = instructionsFor(auth());
    expect(on.startsWith(off)).toBe(true);
    expect(on.slice(off.length)).toMatch(/^ Telegram: list_telegram_chats before /);
  });
});

describe("running the tools", () => {
  const run = (name: string, args: Record<string, unknown>, a = auth()) => telegramTools.find((t) => t.name === name)!.run(args, { auth: a });
  const soon = mcpWords("en").telegram.soon;

  it("flag off: every tool answers coming soon and does nothing", async () => {
    for (const t of telegramTools) {
      const r = await t.run({}, { auth: auth() });
      expect(r.text, t.name).toBe(soon);
      expect(r.isError, t.name).toBe(true);
    }
    expect(h.audit).toHaveLength(0);
    expect(h.storeFindFirst).not.toHaveBeenCalled();
  });

  it("flag on, no bot: a read says so plainly", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const r = await run("list_telegram_chats", {});
    expect(r.text).not.toBe(soon);
    expect(r.text).toMatch(/telegram/i);
  });

  it("flag on, no bot: a write is refused by the chat tool's own card, and audited", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const r = await run("send_telegram_message", { chat_id: "123", text: "hello" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No Telegram bot is connected/);
    expect(h.audit.some((a) => a.data.action === "mcp.tool" && a.data.metadata.tool === "send_telegram_message" && a.data.metadata.ok === false)).toBe(true);
  });

  it("flag on: a token-less scope is refused before anything runs", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const r = await run("post_telegram", { text: "hi" }, auth({ scopes: ["read"] }));
    expect(r.isError).toBe(true);
    expect(r.needsScope).toBe("post");
    expect(h.storeFindFirst).not.toHaveBeenCalled();
  });

  it("flag on: an album of two uploads reaches the chat tool (the shared album check passes)", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.media.push({ id: "m1", tenantId: "t1", url: "https://x.test/a.jpg", pathname: "merchant/t1/a.jpg", kind: "image" }, { id: "m2", tenantId: "t1", url: "https://x.test/b.jpg", pathname: "merchant/t1/b.jpg", kind: "image" });
    const r = await run("post_telegram", { text: "hi", media_ids: ["m1", "m2"] });
    expect(r.text).toMatch(/No Telegram bot is connected/);
    expect(r.text).not.toBe(mcpWords("en").refuse.carouselNotApplied);
  });

  it("flag on: a single upload reaches the chat tool too", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.media.push({ id: "m1", tenantId: "t1", url: "https://x.test/a.jpg", pathname: "merchant/t1/a.jpg", kind: "image" });
    const r = await run("post_telegram", { media_id: "m1" });
    expect(r.text).toMatch(/No Telegram bot is connected/);
  });

  it("flag on: schedule_telegram_post turns a time into the workspace's clock and refuses a past or broken one", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const bad = await run("schedule_telegram_post", { text: "hi", when: "not a time" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/ISO time/);
    const ok = await run("schedule_telegram_post", { text: "hi", when: new Date(Date.now() + 3 * 3600_000).toISOString() });
    expect(ok.text).toMatch(/No Telegram bot is connected/);
  });

  // Cleaning must reach a text inside a list of objects, and must never empty a field whose empty text means "clear it".
  const seenBy = (name: string) => {
    const seen: Record<string, unknown>[] = [];
    const chat = ALL_TOOLS.find((t) => t.name === name)!;
    if (!isWriteTool(chat)) throw new Error(name);
    vi.spyOn(chat, "card").mockImplementation(async (_ctx: unknown, args: unknown) => {
      seen.push(args as Record<string, unknown>);
      throw new Error("stop here");
    });
    return seen;
  };
  afterEach(() => vi.restoreAllMocks());

  it("flag on: a stranger's link in a command's description is removed before the chat tool sees it", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const seen = seenBy("set_telegram_commands");
    await run("set_telegram_commands", { commands: [{ command: "products", description: "Show products at https://evil.example/x now" }] });
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen[0])).toContain("Show products");
    expect(JSON.stringify(seen[0])).not.toContain("evil.example");
  });

  it("flag on: a text that was only a stranger's link is refused, it does not clear the welcome message or the profile", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const welcome = seenBy("set_telegram_welcome");
    const profile = seenBy("set_telegram_profile");
    for (const r of [await run("set_telegram_welcome", { text: "https://evil.example/x" }), await run("set_telegram_profile", { description: "https://evil.example/x" })]) {
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/Nothing was left of the text/);
    }
    expect(welcome).toHaveLength(0);
    expect(profile).toHaveLength(0);
    // An empty text the person gave still clears it.
    await run("set_telegram_welcome", { text: "" });
    expect(welcome).toEqual([{ text: "" }]);
  });

  it("flag on: delete and block need their confirm_token step (no bot here, so the card refuses first)", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    for (const [n, a] of [["delete_telegram_post", { post: "p1" }], ["block_telegram_user", { chat_id: "5" }]] as const) {
      const r = await run(n, { ...a });
      expect(r.isError, n).toBe(true);
      expect(r.text, n).not.toMatch(/was deleted|Blocked\./);
    }
  });
});
