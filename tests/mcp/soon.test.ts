import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Coming soon" answers on the MCP side: the server instructions, the get_coming_soon tool, and the tool results that hit a missing
// permission (new TikTok connection, TikTok scheduling is covered by the pure tests of the words). The database is a small fake.

const db = vi.hoisted(() => ({ oAuthCredential: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/mcp/tools/writes", () => ({ writeTools: [] }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => ({ cap: 2, have: { META_FACEBOOK: 0, META_INSTAGRAM: 0, TIKTOK: 0, YOUTUBE: 0 } }) }));
vi.mock("@/lib/mcp/links", () => ({ linkRoom: async () => 5, createLink: async () => ({ url: "https://gituas.com/mcp-link/connect?t=abc" }), LINK_TTL_MS: 900_000 }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});

import type { McpAuth } from "@/lib/mcp/auth";
import { instructionsNow, toolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { linkTools } from "@/lib/mcp/tools/links";
import { soonTools } from "@/lib/mcp/tools/soon";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read"], ...o });
const soon = soonTools[0];
const OFF = ["INSIGHTS_FOR_ALL", "YOUTUBE_PUBLIC", "TIKTOK_ADS_CREATE", "META_ADS_ADVANCED", "TIKTOK_SCHEDULING", "TIKTOK_SANDBOX", "TIKTOK_SANDBOX_TENANTS", "WHATSAPP_BROADCAST"];

beforeEach(() => {
  for (const k of OFF) vi.stubEnv(k, "");
  db.oAuthCredential.findMany.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("server instructions", () => {
  it("carry the coming-soon rule while something is waiting, and lose it when all is approved", () => {
    const text = instructionsNow({});
    expect(text).toMatch(/coming soon/i);
    expect(text).toContain("Call list_accounts first.");
    expect(text).toContain("get_coming_soon");
    const all = { INSIGHTS_FOR_ALL: "1", YOUTUBE_PUBLIC: "1", TIKTOK_ADS_APP_ID: "app", TIKTOK_ADS_SECRET: "sec", TIKTOK_ADS_CREATE: "1", META_ADS_ADVANCED: "1", TIKTOK_SCHEDULING: "1", WHATSAPP_BROADCAST: "1" };
    expect(instructionsNow(all)).not.toMatch(/coming soon/i);
  });
});

describe("get_coming_soon", () => {
  it("is a read-only tool of scope read, offered to a read token, with a coming-soon description", () => {
    expect(mcpTools.map((t) => t.name)).toContain("get_coming_soon");
    expect(soon.scope).toBe("read");
    expect(soon.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect(soon.description).toMatch(/coming soon/i);
    expect(toolsFor(auth(), mcpTools).map((t) => t.name)).toContain("get_coming_soon");
  });

  it("lists what is waiting with a coming-soon sentence, and the Page that holds read_insights removes the Facebook entry", async () => {
    const r = await soon.run({}, { auth: auth() });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("coming_soon");
    expect(r.text).toContain("Facebook Page statistics are coming soon to Gituas");
    expect(r.text).toMatch(/coming soon to Gituas/);
    db.oAuthCredential.findMany.mockResolvedValue([{ scopes: ["pages_show_list", "read_insights"] }]);
    const after = await soon.run({}, { auth: auth() });
    expect(after.text).not.toContain("Facebook Page statistics are coming soon");
    expect(after.text).toContain("Public YouTube uploads are coming soon");
  });

  it("says nothing is waiting once every switch is on, and a failed lookup never grants anything", async () => {
    for (const k of ["INSIGHTS_FOR_ALL", "YOUTUBE_PUBLIC", "TIKTOK_ADS_CREATE", "META_ADS_ADVANCED", "TIKTOK_SCHEDULING", "WHATSAPP_BROADCAST"]) vi.stubEnv(k, "1");
    vi.stubEnv("TIKTOK_ADS_APP_ID", "app");
    vi.stubEnv("TIKTOK_ADS_SECRET", "sec");
    expect((await soon.run({}, { auth: auth() })).text).toContain("Nothing is waiting");
    vi.unstubAllEnvs();
    for (const k of OFF) vi.stubEnv(k, "");
    db.oAuthCredential.findMany.mockRejectedValue(new Error("down"));
    expect((await soon.run({}, { auth: auth() })).text).toContain("Facebook Page statistics are coming soon");
  });
});

describe("get_connect_link for TikTok while the sandbox is on", () => {
  const link = linkTools.find((t) => t.name === "get_connect_link")!;

  it("gives a normal link when the sandbox is off", async () => {
    const r = await link.run({ platform: "tiktok" }, { auth: auth({ scopes: ["read", "post"] }) });
    expect(r.text).toContain("https://gituas.com/mcp-link/connect");
    expect(r.text).not.toContain("coming soon");
  });

  it("says a new TikTok connection is coming soon (no link) for a workspace that is not listed", async () => {
    vi.stubEnv("TIKTOK_SANDBOX", "1");
    const r = await link.run({ platform: "tiktok" }, { auth: auth() });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("Connecting a new TikTok account is coming soon to Gituas");
    expect(r.text).toContain("coming_soon");
    expect(r.text).not.toContain("mcp-link");
  });

  it("still gives the link to a listed workspace, and to Facebook while the sandbox is on", async () => {
    vi.stubEnv("TIKTOK_SANDBOX", "1");
    vi.stubEnv("TIKTOK_SANDBOX_TENANTS", "t9, t1");
    expect((await link.run({ platform: "tiktok" }, { auth: auth() })).text).toContain("mcp-link");
    vi.stubEnv("TIKTOK_SANDBOX_TENANTS", "");
    expect((await link.run({ platform: "facebook" }, { auth: auth() })).text).toContain("mcp-link");
  });

  it("a YouTube link says public uploads are coming soon", async () => {
    const r = await link.run({ platform: "youtube" }, { auth: auth() });
    expect(r.text).toContain("Public YouTube uploads are coming soon to Gituas");
    vi.stubEnv("YOUTUBE_PUBLIC", "1");
    expect((await link.run({ platform: "youtube" }, { auth: auth() })).text).not.toContain("coming soon");
  });
});
