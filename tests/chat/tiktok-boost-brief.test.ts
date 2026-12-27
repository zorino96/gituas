import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ runTikTokBrief: vi.fn(), loadTikTokBoost: vi.fn() }));
vi.mock("@/lib/ads/tiktok-boost", () => m);

import { get_tiktok_boost_brief } from "@/lib/chat/tools/reads-tiktok-ads";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { validateBrief } from "@/lib/ads/tiktok-brief";

const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th", attachments: [], review: true, deadline: Date.now() + 50_000, ...over });
const parse = (a: unknown) => get_tiktok_boost_brief.schema.parse(a);

const v = validateBrief({ objective: "Video views", locations: ["Erbil"], ageBands: ["18-24", "25-34"], gender: "All", interests: ["Music"], dailyUsd: 40, days: 5, adText: "New bag", hashtags: ["bag"], reasons: ["Short videos sell here."] });
if (!v.ok) throw new Error("brief");
const saved = { at: "2026-12-04T10:00:00.000Z", source: { kind: "link" as const, ref: "https://www.tiktok.com/@a/video/1" }, about: "", lang: "en", brief: v.brief, dropped: ["interest: Crypto"] };

beforeEach(() => {
  m.runTikTokBrief.mockReset();
  m.loadTikTokBoost.mockReset();
});

describe("get_tiktok_boost_brief", () => {
  it("is a shop read tool for the roles that may engage (the registry and MCP bridge are checked in reads.test.ts)", () => {
    expect(get_tiktok_boost_brief).toMatchObject({ risk: "read", kinds: ["shop"], permission: "engage" });
    expect(get_tiktok_boost_brief.untrusted).toBeFalsy();
  });

  it("takes only post, link, about and refresh", () => {
    expect(() => parse({ budget: 5 })).toThrow();
    expect(parse({ link: "https://vm.tiktok.com/x/", about: "bag", refresh: true })).toMatchObject({ refresh: true });
  });

  it("without arguments lists the TikTok posts and the plans already saved, and asks the AI for nothing", async () => {
    m.loadTikTokBoost.mockResolvedValue({ posts: [{ id: "p1", at: "2026-12-03T09:00:00.000Z", account: null, url: null }], saved: { "TT:p1": saved }, left: 3 });
    const r = await get_tiktok_boost_brief.run(ctx(), parse({}));
    expect(m.runTikTokBrief).not.toHaveBeenCalled();
    expect(r.data).toMatchObject({ posts: [{ id: "p1" }], saved_plans: 1, analyses_left_today: 3 });
    expect(r.view?.[0]).toMatchObject({ kind: "list" });
  });

  it("says so, in the person's language, when there are no TikTok posts", async () => {
    m.loadTikTokBoost.mockResolvedValue({ posts: [], saved: {}, left: 1 });
    const r = await get_tiktok_boost_brief.run(ctx({ lang: "ar" }), parse({}));
    expect(r.view?.[0]).toMatchObject({ kind: "note" });
    expect(JSON.stringify(r.view)).toMatch(/[؀-ۿ]/);
  });

  it("returns the plan with a button to TikTok Ads Manager and says nothing was created", async () => {
    m.runTikTokBrief.mockResolvedValue({ ok: true, key: "TT:1", saved, left: 2, cached: false });
    const r = await get_tiktok_boost_brief.run(ctx(), parse({ link: "https://www.tiktok.com/@a/video/1", about: "bag" }));
    expect(m.runTikTokBrief).toHaveBeenCalledWith({ tenantId: "t1", lang: "en", post: undefined, link: "https://www.tiktok.com/@a/video/1", about: "bag", force: undefined });
    expect(r.data).toMatchObject({ goal: "Video views", places: ["Erbil"], daily_budget_usd: 40, total_usd: 200, daily_budget_iqd: 52_400, days: 5, total_iqd: 262_000, interests: ["Music"], removed_not_in_tiktok: ["interest: Crypto"] });
    expect(String((r.data as { next: string }).next)).toMatch(/created nothing at TikTok/);
    const stats = r.view?.find((b) => b.kind === "stats");
    expect(stats && "cta" in stats ? stats.cta?.href : null).toBe("https://ads.tiktok.com/i18n/dashboard");
  });

  it("gives an old saved plan (dinar only) its dollars beside the dinar", async () => {
    const old = { ...v.brief, dailyMinor: 40_000, totalMinor: 200_000 };
    delete old.dailyUsd;
    m.runTikTokBrief.mockResolvedValue({ ok: true, key: "TT:1", saved: { ...saved, brief: old }, left: 2, cached: true });
    const r = await get_tiktok_boost_brief.run(ctx(), parse({ link: "https://www.tiktok.com/@a/video/1" }));
    expect(r.data).toMatchObject({ daily_budget_usd: 31, total_usd: 155, daily_budget_iqd: 40_000, total_iqd: 200_000 });
    expect(get_tiktok_boost_brief.description).toContain("a daily budget in US dollars");
  });

  it("refuses with a plain reason for the model on every failure", async () => {
    for (const error of ["need_input", "empty", "invalid", "not_found", "limit", "ai"] as const) {
      m.runTikTokBrief.mockResolvedValue({ ok: false, error });
      await expect(get_tiktok_boost_brief.run(ctx(), parse({ link: "x" }))).rejects.toBeInstanceOf(ToolRefusal);
    }
  });

  it("says the campaign can be created paused where this workspace's gate is open, and keeps coming soon elsewhere", async () => {
    m.runTikTokBrief.mockResolvedValue({ ok: true, key: "TT:1", saved, left: 2, cached: false });
    vi.stubEnv("TIKTOK_ADS_APP_ID", "app");
    vi.stubEnv("TIKTOK_ADS_SECRET", "sec");
    vi.stubEnv("TIKTOK_ADS_CREATE", "");
    vi.stubEnv("TIKTOK_ADS_CREATE_TENANTS", "t1");
    try {
      const open = (await get_tiktok_boost_brief.run(ctx(), parse({ link: "https://www.tiktok.com/@a/video/1" }))).data as Record<string, unknown>;
      expect(open).toMatchObject({ plan_key: "TT:1", coming_soon: undefined });
      expect(String(open.create_in_app)).toMatch(/\/app\/boost$/);
      expect(String(open.next)).toMatch(/PAUSED/);
      expect(String(open.next)).toContain("daily budget in US dollars");
      const shut = (await get_tiktok_boost_brief.run(ctx({ tenantId: "t2" }), parse({ link: "https://www.tiktok.com/@a/video/1" }))).data as Record<string, unknown>;
      expect(shut.create_in_app).toBeUndefined();
      expect(shut.coming_soon).toMatchObject({ id: "tiktok_ads_create" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
