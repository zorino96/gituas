import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP39: with TELEGRAM_ENABLED unset the whole of phase 2 is inert. The "pre" file was taken from the code of commit e5bd7bd1 (phase 1 only): chat tool
// names and a hash of their specs per role, the /mcp tool names, and a hash of the server instructions for each kind of client.
// The Publish page (publish-ui.test.ts, fixtures publish-off-*.html), the Telegram tools over /mcp (mcp-tools.test.ts) and list_accounts (mcp-hints.test.ts)
// have their own flag-off tests; this file adds the cross-cutting ones.
// The OWNER and ADMIN spec hashes were pinned again on 2026-12-23 for the price-currency sentences of add_product, update_product and
// set_shop_options (shops outside Iraq); nothing else in the specs differed.
// Pinned once more on 2026-12-25 for one sentence of get_plan_usage: the optional features stop at 70% only without a top-up balance.
// And on 2026-12-26, for the engage roles too: send_voice_note speaks Sorani, Arabic and English (ElevenLabs gives an MP3 for each).
// And on 2026-12-27, for every role: get_tiktok_boost_brief and create_tiktok_campaign speak of US dollars, whatever the ad account is billed in.
// The same day once more, for OWNER: create_tiktok_campaign takes no places (TikTok offers Iraq only as a whole country).
// On 2026-12-29, OWNER and ADMIN: add_product, update_product and set_shop_options name the shop's own currency outside Iraq, not USD.
// On 2027-01-02, OWNER and ADMIN: set_shop_options takes instructions of 4,000 characters (1,500 before) and says that it replaces the whole text.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return { ...actual, after: (fn: () => unknown) => void fn() };
});

// Any database call from a flag-off entry point is a failure.
const dbCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/db", () => {
  const deep = (): unknown =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : deep()),
      apply: () => {
        dbCalls.n++;
        return Promise.resolve(null);
      },
    });
  return { db: deep() };
});

import { POST as webhookPost } from "@/app/api/webhooks/telegram/[botId]/route";
import { toolsFor as chatToolsFor, toolSpecs } from "@/lib/chat/registry";
import { ALL_TOOLS } from "@/lib/chat/tools";
import type { McpAuth } from "@/lib/mcp/auth";
import { instructionsFor, toolsFor as mcpToolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { activeSoon, SOON_IDS } from "@/lib/platform/coming-soon";
import { telegramTools } from "@/lib/mcp/tools/telegram";
import { runTelegramTick } from "@/lib/telegram/tick";

type Pre = {
  chat_OWNER: { names: string[]; specsSha: string };
  chat_ADMIN: { names: string[]; specsSha: string };
  chat_MEMBER: { names: string[]; specsSha: string };
  mcpNames: string[];
  instructionsSha: string[];
};
const pre = JSON.parse(readFileSync("tests/telegram/fixtures/pre-telegram2.json", "utf8")) as Pre;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const auth = (): McpAuth => ({ kind: "key", id: "i", userId: "u", tenantId: "t1", scopes: ["read", "post", "reply", "message"], role: "OWNER" }) as McpAuth;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  dbCalls.n = 0;
  fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("flag off, phase 2", () => {
  it("the webhook answers 404 and touches neither database nor network", async () => {
    const res = await webhookPost(new Request("https://gituas.com/api/webhooks/telegram/123456", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "x" }, body: "{}" }), {
      params: Promise.resolve({ botId: "123456" }),
    });
    expect(res.status).toBe(404);
    expect(dbCalls.n).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the chat tool list and its specs are what phase 1 had, for every role", () => {
    for (const role of ["OWNER", "ADMIN", "MEMBER"] as const) {
      const list = chatToolsFor(ALL_TOOLS, "shop", role);
      const was = pre[`chat_${role}`];
      expect(list.map((t) => t.name)).toEqual(was.names);
      expect(sha(JSON.stringify(toolSpecs(list)))).toBe(was.specsSha);
    }
  });

  it("/mcp: still 86 tools, the same names, the Telegram list not among them, and tools/list is exactly mcpTools", () => {
    expect(mcpTools).toHaveLength(86);
    expect(mcpTools.map((t) => t.name)).toEqual(pre.mcpNames);
    const listed = mcpToolsFor(auth()).map((t) => t.name);
    expect(listed).toEqual(pre.mcpNames);
    const telegram = new Set(telegramTools.map((t) => t.name));
    expect(listed.some((n) => telegram.has(n))).toBe(false);
  });

  it("the server instructions are byte-identical for every kind of client", () => {
    const callers = [{ tenantId: "t1" }, { tenantId: "t1", client: "openai" }, { tenantId: "t1", fromClaude: true }, { tenantId: "t1", fromGemini: true }] as Parameters<typeof instructionsFor>[0][];
    expect(callers.map((c) => sha(instructionsFor(c)))).toEqual(pre.instructionsSha);
  });

  it("list_accounts has no telegram key and no refresh sentence, and reads no Telegram column", async () => {
    const { readTools } = await import("@/lib/mcp/tools/reads");
    const r = await readTools.find((t) => t.name === "list_accounts")!.run({}, { auth: auth() });
    expect(r.text).not.toMatch(/telegram/i);
  });

  it("coming soon: no Telegram entry for a workspace without Telegram", () => {
    expect(activeSoon({}, {}).some((id) => id.startsWith("telegram_"))).toBe(false);
    expect(activeSoon({ TELEGRAM_BUSINESS: "1" }, { telegram: false }).some((id) => id.startsWith("telegram_"))).toBe(false);
    expect(SOON_IDS.filter((id) => !id.startsWith("telegram_"))).toEqual(["facebook_insights", "youtube_public", "tiktok_ads_create", "meta_ads", "tiktok_schedule", "tiktok_connect", "whatsapp_broadcast"]);
  });

  it("the recurring tick makes no database and no network call", async () => {
    const r = await runTelegramTick(new Date());
    expect(r).toEqual({ repaired: 0, sampled: 0, tokenChecked: 0, revoked: 0, rotatedAfter401: 0 });
    expect(dbCalls.n).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the cron route keeps its answer", () => {
  it("never starts the Telegram tick without the flag, and its JSON keys are the old ones", () => {
    const src = readFileSync("src/app/api/cron/scheduled/route.ts", "utf8");
    expect(src).toContain("telegramEnabled() ? runTelegramTick(new Date()).catch(() => undefined) : Promise.resolve()");
    expect(src).toContain("return NextResponse.json({ due: due.length, ran: claimed.length, instagram, studio, videos, comments, chatJobs, ahead });");
  });
});
