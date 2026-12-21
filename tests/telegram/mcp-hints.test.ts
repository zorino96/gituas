import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP34: what old AI-app connections and the connect hub say about Telegram. Flag off: list_accounts, the server instructions and the hub are exactly
// what they were. Flag on: a telegram key and the refresh sentence on list_accounts, one Telegram sentence in the instructions, a Telegram step in the hub.
// The bot token never appears in any of it.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  linkTenant: "t1",
  bot: null as null | { tgBotUsername: string | null },
  remembered: [] as string[],
  redirected: [] as string[],
  linkPayload: {} as Row,
}));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    h.redirected.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/app/app/data", () => ({
  rememberWorkspace: async (id: string) => void h.remembered.push(id),
  loadAccountLists: async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    store: {
      findFirst: async (a: { where: Row }) => ("tgBotId" in a.where ? h.bot : null),
      findMany: async () => [{ plan: "FREE" }],
    },
    tenant: { findUnique: async () => ({ kind: "MERCHANT", plan: "FREE", name: "Shop" }) },
    oAuthCredential: { findMany: async () => [] },
    membership: { findFirst: async () => ({ role: "OWNER", tenant: { kind: "MERCHANT" } }) },
  },
}));
vi.mock("@/lib/mcp/links", async (orig) => ({
  ...(await orig<object>()),
  peekLink: async () => ({ ok: true, link: { tenantId: h.linkTenant, payload: h.linkPayload } }),
  consumeLink: async () => ({ ok: false }),
}));
vi.mock("@/lib/mcp/flags", () => ({ mcpEnabled: () => true, mcpTenantAllowed: () => true }));
vi.mock("@/lib/platform/tiktok-soon", () => ({ tiktokConnectSoon: async () => false }));
vi.mock("@/app/mcp-link/shell", () => ({ linkProblem: () => "problem", linkShell: async (r: (l: string) => unknown) => r("en") }));
vi.mock("@/app/mcp-link/connect/connect-button", () => ({
  ConnectButton: (p: { platform?: string; label?: string }) => `[button ${p.platform ?? "single"} ${p.label ?? ""}]`,
}));
vi.mock("@/app/app/assistant/chat-connect-error", () => ({ connectErrorNotice: () => undefined }));
vi.mock("@/lib/i18n", () => ({ dict: () => ({}), getLang: async () => "en", dirOf: () => "ltr" }));
vi.mock("@/lib/mcp/limits", async (orig) => ({ ...(await orig<object>()), readPlan: async () => null }));
vi.mock("@/lib/whatsapp/billing-core", () => ({ paymentStatusOf: vi.fn() }));
vi.mock("@/lib/mcp/tools/writes", () => ({ writeTools: [] }));

import ConnectLinkPage from "@/app/mcp-link/connect/page";
import { continueConnectAction } from "@/app/mcp-link/connect/actions";
import type { McpAuth } from "@/lib/mcp/auth";
import { instructionsFor, instructionsNow } from "@/lib/mcp/server";
import { TELEGRAM_HUB, TELEGRAM_INSTRUCTION, TELEGRAM_REFRESH_HINT, telegramAccountEntry } from "@/lib/mcp/telegram-hints";
import { readTools } from "@/lib/mcp/tools/reads";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read"], ...o });
const accounts = () => readTools.find((t) => t.name === "list_accounts")!;
const TOKEN_SHAPE = /\d{5,16}:[A-Za-z0-9_-]{30,50}/;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  h.userId = "u1";
  h.linkTenant = "t1";
  h.bot = null;
  h.linkPayload = {};
  h.remembered.length = 0;
  h.redirected.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("list_accounts", () => {
  it("flag off: no telegram key and no refresh sentence, for ChatGPT and for the others", async () => {
    for (const client of [undefined, "openai"] as const) {
      const r = await accounts().run({}, { auth: auth({ client }) });
      expect(r.text).not.toMatch(/telegram/i);
    }
  });

  it("flag on: a telegram key (yes or no and the @name only) and the refresh sentence after the list; ChatGPT gets it before the list", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.bot = { tgBotUsername: "my_shop_bot" };
    const r = await accounts().run({}, { auth: auth() });
    const json = JSON.parse(r.text.split("\n")[0]);
    expect(json.telegram).toMatchObject({ connected: true, username: "my_shop_bot", link: "/app/telegram" });
    expect(Object.keys(json.telegram).sort()).toEqual(["connected", "hint", "link", "username"]);
    expect(r.text.endsWith(TELEGRAM_REFRESH_HINT)).toBe(true);
    const gpt = await accounts().run({}, { auth: auth({ client: "openai" }) });
    expect(gpt.text.startsWith(TELEGRAM_REFRESH_HINT)).toBe(true);
    expect(r.text).not.toMatch(TOKEN_SHAPE);
  });

  it("flag on, no bot: connected false; a read that fails still answers", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    expect(await telegramAccountEntry("t1")).toMatchObject({ connected: false, username: null });
    const r = await accounts().run({}, { auth: auth() });
    expect(JSON.parse(r.text.split("\n")[0]).telegram.connected).toBe(false);
  });

  it("flag on only for other workspaces (TELEGRAM_TENANTS): this one is byte-identical to flag off", async () => {
    const off = await accounts().run({}, { auth: auth() });
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    vi.stubEnv("TELEGRAM_TENANTS", "other");
    expect(await accounts().run({}, { auth: auth() })).toEqual(off);
  });

  it("the refresh sentence names the tool to look for and the fix", () => {
    expect(TELEGRAM_REFRESH_HINT).toMatch(/telegram_status/);
    expect(TELEGRAM_REFRESH_HINT).toMatch(/Refresh/);
  });
});

describe("server instructions", () => {
  const callers: Parameters<typeof instructionsFor>[0][] = [{ tenantId: "t1" }, { tenantId: "t1", client: "openai" }, { tenantId: "t1", fromClaude: true }, { tenantId: "t1", fromGemini: true }];

  it("flag off: no Telegram sentence for any client", () => {
    for (const c of callers) expect(instructionsFor(c)).not.toMatch(/telegram/i);
    expect(instructionsFor({ tenantId: "t1" })).toBe(instructionsNow());
  });

  it("flag on: the same text plus one Telegram sentence with the read-before-write order and no token", () => {
    const before = callers.map((c) => instructionsFor(c));
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    callers.forEach((c, i) => {
      const t = instructionsFor(c);
      expect(t).toBe(`${before[i]} ${TELEGRAM_INSTRUCTION}`);
    });
    for (const rule of [/list_telegram_chats before send_telegram_message/, /list_telegram_posts before edit_telegram_post/, /list_telegram_channels before post_telegram/, /token is never entered/]) expect(TELEGRAM_INSTRUCTION).toMatch(rule);
    expect(TELEGRAM_INSTRUCTION).not.toMatch(TOKEN_SHAPE);
  });
});

describe("connect hub", () => {
  const render = async () => renderToStaticMarkup(await ConnectLinkPage({ searchParams: Promise.resolve({ t: "tok" }) }) as React.ReactElement);

  it("flag off: the five platforms only, no Telegram", async () => {
    const html = await render();
    expect(html).toContain("[button whatsapp WhatsApp]");
    expect(html).not.toMatch(/telegram/i);
  });

  it("flag on: a Telegram step with the one line, in all three languages' words", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    const html = await render();
    expect(html).toContain("[button telegram Telegram]");
    expect(html).toContain("about 3 minutes");
    for (const l of ["en", "ckb", "ar"] as const) {
      expect(TELEGRAM_HUB[l].hint.length).toBeGreaterThan(20);
      expect(TELEGRAM_HUB[l].hint).not.toMatch(TOKEN_SHAPE);
    }
  });

  it("the Telegram button makes the link's workspace active and opens /app/telegram without using the hub link up; flag off refuses", async () => {
    const press = async () => {
      try {
        return await continueConnectAction("tok", "telegram");
      } catch (e) {
        if ((e as Error).message !== "NEXT_REDIRECT") throw e;
        return "redirected" as const;
      }
    };
    expect(await press()).toEqual({ ok: false });
    expect(h.remembered).toEqual([]);
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    expect(await press()).toBe("redirected");
    expect(h.remembered).toEqual(["t1"]);
    expect(h.redirected).toEqual(["/app/telegram"]);
  });

  it("a single-platform link never carries telegram, and a non-hub link is refused for it", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.linkPayload = { platform: "facebook" };
    expect(await continueConnectAction("tok", "telegram")).toEqual({ ok: false });
    expect(h.remembered).toEqual([]);
  });
});
