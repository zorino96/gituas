import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ChatGPT's directory allows no checkout link, no upgrade talk and no subscription price in a tool; Claude and every other app keep the
// payment link. Both are driven through the real /mcp route and the real tools, with only the database and the platform calls replaced.
// The other apps' answers are pinned in fixtures/default-plan-texts.json, which was written by the server BEFORE ChatGPT was told apart
// (version 1.0.2): byte-identical means exactly that. Rewrite it only on purpose, with WRITE_PLAN_TEXTS=1.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  grants: [] as Row[],
  clients: [] as Row[],
  audit: [] as Row[],
  tenant: {} as Row,

  brokenClients: false,
}));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => {
  const key = (w: Row) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      mcpGrant: {
        findUnique: async ({ where }: Row) => h.grants.find((g) => (where.id ? g.id === where.id : g.accessHash === where.accessHash)) ?? null,
        update: async () => ({}),
      },
      mcpClient: {
        findUnique: async ({ where }: Row) => {
          if (h.brokenClients) throw new Error("down");
          return h.clients.find((c) => c.clientId === where.clientId) ?? null;
        },
      },
      mcpApiKey: { findUnique: async () => null },
      membership: { findFirst: async () => ({ role: "OWNER", tenant: { kind: "MERCHANT" } }), updateMany: async () => ({ count: 1 }) },
      usage: {
        upsert: async (a: Row) => {
          const k = key(a.where.tenantId_month_metric);
          h.counters.set(k, (h.counters.get(k) ?? 0) + a.update.count.increment);
          return { count: h.counters.get(k) };
        },
        findUnique: async (a: Row) => {
          const n = h.counters.get(key(a.where.tenantId_month_metric));
          return n === undefined ? null : { count: n };
        },
        updateMany: async (a: Row) => {
          const k = key(a.where);
          if ((h.counters.get(k) ?? 0) > 0) h.counters.set(k, h.counters.get(k)! - a.data.count.decrement);
          return { count: 1 };
        },
      },
      auditLog: {
        create: async (a: Row) => void h.audit.push(a.data),
        findFirst: async (a: Row) => {
          const rid = a.where.AND[0].metadata.equals;
          const row = h.audit.find((x) => x.metadata.rid === rid && x.metadata.ok === true);
          return row ? { metadata: row.metadata } : null;
        },
      },
      tenant: { findUnique: async () => h.tenant },
      store: { findFirst: async () => null, findMany: async () => [{ igUsername: "myshop", name: "My Shop", plan: "FREE" }] },
      oAuthCredential: { findFirst: async () => ({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", scopes: [] }), findMany: async () => [], update: async () => ({}) },
    },
  };
});
vi.mock("@/app/app/data", () => ({
  loadAccountLists: async () => ({ META_FACEBOOK: [{ id: "p1", name: "My Page" }], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
  loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn(),
}));
vi.mock("@/lib/oauth/account-limit", async (orig) => ({ ...(await orig<object>()), accountUsage: async () => ({ cap: 2, have: { META_FACEBOOK: 2 } }) }));

// The connect tool at the account limit still makes a link (for reconnecting): a fixed address, so the saved texts stay comparable.
vi.mock("@/lib/mcp/links", async (orig) => ({ ...(await orig<object>()), linkRoom: async () => 5, createLink: async () => ({ url: "https://gituas.com/mcp-link/connect?t=test" }) }));

import { POST } from "@/app/mcp/route";
import { ToolRefusal } from "@/lib/chat/types";
import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { REFUSAL } from "@/lib/chat/tools/reads-tiktok-ads";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { baghdadDay } from "@/lib/ai/slots";
import { MCP_MESSAGE_MONTH_METRIC, MCP_MONTH_METRIC, MCP_READ_DAY_METRIC, MCP_REPLY_MONTH_METRIC, mcpMonth } from "@/lib/mcp/limits";
import { resetRateForTests } from "@/lib/mcp/rate";
import { sha256hex } from "@/lib/mcp/tokens";

const FIXTURE = "tests/mcp/fixtures/default-plan-texts.json";
const NOW = new Date("2026-12-12T09:00:00Z");
const PLANS = "https://gituas.com/en/pricing";
/** What ChatGPT must never read: our payment page, the price, or a push to a paid plan. */
const SELLING = /app\/billing|\$\s?\d|pay_?url|"price"|pay here|upgrade|plan is bigger|checkout|payment link|unlimited is/i;

const REDIRECTS: Record<string, string[]> = {
  claude: ["https://claude.ai/api/mcp/auth_callback"],
  chatgpt: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  chatgptNew: ["https://chatgpt.com/connector/oauth/abc"],
  openai: ["https://platform.openai.com/callback"],
  fake: ["https://chatgpt.com.evil.example/cb", "https://notopenai.com/cb", "http://chatgpt.com/cb"],
  desktop: ["http://localhost:7777/callback"],
};

async function rpc(app: string, method: string, params: unknown = {}, headers: Record<string, string> = {}): Promise<Row> {
  const r = await POST(new Request("https://gituas.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer gat_${app}_token`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  expect(r.status).toBe(200);
  return (await r.json()).result;
}
const call = (app: string, name: string, args: Row = {}) => rpc(app, "tools/call", { name, arguments: args });
const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } };
const setMonth = (metric: string, n: number) => h.counters.set(`t1|${mcpMonth()}|${metric}`, n);
const POST_ARGS = { platforms: ["facebook"], caption: "New shoes today" };
const REPLY_ARGS = { platform: "FB", comment: "c1", text: "Thank you" };

/** Every answer that talks about the plan, one by one, as the app named receives it. */
const PATHS: Record<string, (app: string) => Promise<unknown>> = {
  "server instructions": async (app) => (await rpc(app, "initialize", INIT)).instructions,
  "get_plan description": async (app) => (await rpc(app, "tools/list")).tools.find((t: Row) => t.name === "get_plan").description,
  "get_plan on Free": (app) => call(app, "get_plan"),
  "get_plan after a plan ended": (app) => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: new Date("2026-12-01T09:00:00Z") };
    return call(app, "get_plan");
  },
  "get_plan on a paid plan": (app) => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: new Date("2027-01-01T09:00:00Z") };
    return call(app, "get_plan");
  },
  "list_accounts with plenty left": (app) => call(app, "list_accounts"),
  "list_accounts when running low": (app) => {
    setMonth(MCP_MONTH_METRIC, 27);
    return call(app, "list_accounts");
  },
  "post over the month": (app) => {
    setMonth(MCP_MONTH_METRIC, 30);
    return call(app, "post_now", POST_ARGS);
  },
  "reply over the month": (app) => {
    setMonth(MCP_REPLY_MONTH_METRIC, 100);
    return call(app, "reply_to_comment", REPLY_ARGS);
  },
  "message over the month": (app) => {
    setMonth(MCP_MESSAGE_MONTH_METRIC, 100);
    return call(app, "send_message", { platform: "FB", conversation: "c1", text: "Hello" });
  },
  "post that leaves few": (app) => {
    setMonth(MCP_MONTH_METRIC, 26);
    return call(app, "post_now", POST_ARGS);
  },
  "reply that leaves few": (app) => {
    setMonth(MCP_REPLY_MONTH_METRIC, 95);
    return call(app, "reply_to_comment", REPLY_ARGS);
  },
  "platform reads over the day": (app) => {
    h.counters.set(`t1|${baghdadDay()}|${MCP_READ_DAY_METRIC}`, 300);
    return call(app, "list_comments");
  },
  "connect link over the account limit": (app) => call(app, "get_connect_link", { platform: "facebook" }),
  "TikTok plan over the day": (app) => call(app, "get_tiktok_boost_brief", { post: "p1" }),
  "a permission that was not granted": (app) => {
    h.grants.find((g) => g.clientId === app)!.scopes = "read reply";
    return call(app, "reply_to_comments", { platform: "FB", items: [{ comment: "c1", from: "Sara" }], privateText: "Hello" });
  },
};

function fresh() {
  h.counters.clear();
  h.audit.length = 0;
  h.brokenClients = false;
  h.tenant = { kind: "MERCHANT", whatsappNumber: null, mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null };
  h.clients = Object.entries(REDIRECTS).map(([clientId, redirectUris]) => ({ clientId, name: "Claude", redirectUris }));
  h.grants = [...Object.keys(REDIRECTS), "gone"].map((app) => ({ id: `g_${app}`, clientId: app, accessHash: sha256hex(`gat_${app}_token`), userId: "u1", tenantId: "t1", scopes: "read post reply message", accessExpiresAt: new Date(NOW.getTime() + 3_600_000), revokedAt: null }));
  resetRateForTests();
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  fresh();
  for (const name of ["post_now", "reply_to_comment", "send_message"]) {
    const t = WRITE_TOOLS.find((x) => x.name === name)!;
    vi.spyOn(t, "card").mockResolvedValue({ title: "x", lines: [] } as never);
    vi.spyOn(t, "execute").mockResolvedValue({ ok: true, text: "Done." } as never);
  }
  vi.spyOn(READ_TOOLS.find((x) => x.name === "get_tiktok_boost_brief")!, "run").mockRejectedValue(new ToolRefusal(REFUSAL.limit));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function all(app: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [name, path] of Object.entries(PATHS)) {
    fresh();
    out[name] = await path(app);
  }
  return out;
}

describe("the plan's limits, per AI app", () => {
  it("Claude's answers are byte-identical to the ones before ChatGPT was told apart", async () => {
    const got = JSON.stringify(await all("claude"), null, 1);
    if (process.env.WRITE_PLAN_TEXTS === "1") writeFileSync(FIXTURE, got);
    expect(got).toBe(readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n"));
    expect(got).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
  });

  it("so are those of an app on this computer, an unknown client, a look-alike address and a client that cannot be read", async () => {
    const claude = await all("claude");
    for (const app of ["desktop", "fake", "gone"]) expect(await all(app), app).toEqual(claude);
    fresh();
    h.brokenClients = true;
    expect(await call("chatgpt", "get_plan")).toEqual(claude["get_plan on Free"]);
  });

  it("ChatGPT reads no payment link, no price and no upgrade talk on any path", async () => {
    for (const app of ["chatgpt", "chatgptNew", "openai"]) {
      for (const [name, answer] of Object.entries(await all(app))) expect(JSON.stringify(answer), `${app}: ${name}`).not.toMatch(SELLING);
    }
    // "price" is a real argument value there (an order detail a WhatsApp template can fill in), so only that word is let through.
    expect(JSON.stringify(await rpc("chatgpt", "tools/list")).replaceAll('"price"', "")).not.toMatch(SELLING);
  });

  it("ChatGPT still gets the facts (used, left, reset day) and the plans page", async () => {
    const got = await all("chatgpt");
    const text = (name: string): string => (got[name] as Row).content[0].text;
    for (const name of ["get_plan on Free", "get_plan after a plan ended", "post over the month", "reply over the month", "message over the month", "platform reads over the day", "connect link over the account limit"]) expect(text(name), name).toContain(PLANS);
    // While something is still left, no plans page is added unasked (it would read as a nudge to upgrade).
    for (const name of ["list_accounts when running low", "post that leaves few", "reply that leaves few"]) expect(text(name), name).not.toContain(PLANS);
    expect(text("list_accounts when running low")).toContain("Plan: Free, running low this month: 3 of 30 posts");
    expect(text("post over the month")).toContain("the free plan's 30 posts for this month are used; nothing was sent; the allowance restarts on 2027-01-01");
    expect(text("post over the month")).toContain(`"plansPage":"${PLANS}"`);
    expect(text("post that leaves few")).toContain("3 of 30 free posts left this month (restarts 2027-01-01)");
    expect(text("get_plan on Free")).toContain(`"plans_page":"${PLANS}"`);
    expect(text("get_plan after a plan ended")).toContain("MCP Unlimited ended on 2026-12-01");
    expect(text("connect link over the account limit")).toContain("This plan allows 2 connected accounts.");
    expect(text("TikTok plan over the day")).toContain("Tell the person to try tomorrow; do not retry.");
    // Nothing to leave out on these: the same answer as everyone's.
    const claude = await all("claude");
    for (const name of ["get_plan on a paid plan", "list_accounts with plenty left"]) expect(got[name], name).toEqual(claude[name]);
  });

  it("the caller's own words (client name, user agent) change nothing", async () => {
    const plain = await call("claude", "get_plan");
    const r = await rpc("claude", "tools/call", { name: "get_plan", arguments: {} }, { "user-agent": "openai-mcp/1.0 ChatGPT", origin: "https://chatgpt.com", referer: "https://chatgpt.com/" });
    expect(r).toEqual(plain);
    const init = { ...INIT, clientInfo: { name: "ChatGPT", version: "1" } };
    expect((await rpc("claude", "initialize", init)).instructions).toContain("payment links");
    expect((await rpc("chatgpt", "initialize", { ...INIT, clientInfo: { name: "claude-ai", version: "1" } })).instructions).not.toContain("payment");
  });

  it("a repeated request_id never hands ChatGPT the answer another app got", async () => {
    h.counters.set(`t1|${mcpMonth()}|${MCP_MONTH_METRIC}`, 26);
    expect((await call("claude", "post_now", { ...POST_ARGS, request_id: "r1" })).content[0].text).toContain("app/billing");
    expect((await call("chatgpt", "post_now", { ...POST_ARGS, request_id: "r1" })).content[0].text).not.toMatch(SELLING);
    expect((await call("chatgpt", "post_now", { ...POST_ARGS, request_id: "r1" })).content[0].text).toContain("already done");
  });
});

describe("what tools/list says about signing in and risk", () => {
  it("every tool (86, and add_chat_files for ChatGPT) names its OAuth scope in _meta.securitySchemes, for every app", async () => {
    const { mcpTools } = await import("@/lib/mcp/tools");
    for (const app of ["claude", "chatgpt"]) {
      const { tools } = await rpc(app, "tools/list");
      expect(tools).toHaveLength(app === "chatgpt" ? 87 : 86);
      expect(tools.some((t: Row) => t.name === "add_chat_files")).toBe(app === "chatgpt");
      for (const t of tools.filter((x: Row) => x.name !== "add_chat_files")) {
        const scheme = { securitySchemes: [{ type: "oauth2", scopes: [mcpTools.find((x) => x.name === t.name)!.scope] }] };
        // get_upload_link also names the in-chat upload box (MCP Apps, upload-app.ts).
        expect(t._meta, t.name).toEqual(t.name === "get_upload_link" ? { ...scheme, ui: { resourceUri: "ui://gituas/upload-v1.html" }, "openai/outputTemplate": "ui://gituas/upload-v1.html" } : scheme);
      }
    }
  });

  it("only these write tools are not destructive: they add something new or hand over a link", async () => {
    const { tools } = await rpc("claude", "tools/list");
    const writes = tools.filter((t: Row) => !t.annotations.readOnlyHint);
    expect(writes).toHaveLength(49);
    // An automatic rule is added, paused or switched back on: nothing is lost, and it can be paused or deleted later (delete_rule is destructive).
    expect(writes.filter((t: Row) => !t.annotations.destructiveHint).map((t: Row) => t.name).sort()).toEqual(["add_file_from_url", "create_rule", "create_whatsapp_qr", "create_whatsapp_template", "get_connect_link", "get_upload_link", "pause_rule", "post_tiktok", "resume_rule", "schedule_post"]);
    for (const name of ["update_page_info", "set_messenger_profile", "set_persistent_menu", "set_ice_breakers", "set_whatsapp_ice_breakers", "set_whatsapp_profile", "set_shop_location", "set_order_notices", "set_instagram_comments", "set_youtube_thumbnail", "edit_whatsapp_template", "hide_comment", "send_typing_or_seen"]) {
      expect(tools.find((t: Row) => t.name === name).annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    }
  });

  it("a missing permission tells ChatGPT to offer the sign-in again, and nobody else", async () => {
    const path = PATHS["a permission that was not granted"];
    const gpt = (await path("chatgpt")) as Row;
    expect(gpt.isError).toBe(true);
    expect(gpt._meta["mcp/www_authenticate"]).toEqual(['Bearer resource_metadata="https://gituas.com/.well-known/oauth-protected-resource", error="insufficient_scope", error_description="This permission was not granted.", scope="message"']);
    expect(((await path("claude")) as Row)._meta).toBeUndefined();
  });
});
