import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ prepareTikTokCampaign: vi.fn(), createTikTokCampaign: vi.fn(), cache: {} as Record<string, unknown> }));
vi.mock("@/lib/ads/tiktok-create", () => ({ prepareTikTokCampaign: m.prepareTikTokCampaign, createTikTokCampaign: m.createTikTokCampaign }));
vi.mock("@/lib/boost/cache", () => ({ readBoostCache: async () => ({ day: "2026-12-04", used: 0, posts: {}, tiktok: m.cache }) }));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({ cleanAttachments: () => [], resolveShop: vi.fn(), runShopToolNamed: vi.fn() }));
vi.mock("@/app/app/data", () => ({ loadConnections: vi.fn() }));
vi.mock("@/lib/chat/jobs", () => ({ linkChatJob: vi.fn() }));

import { TIKTOK_ADS_WRITE_TOOLS } from "@/lib/chat/tools/writes-tiktok-ads";
import { decide } from "@/lib/chat/guard";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { schedule, termsHash, type TikTokCampaignTerms } from "@/lib/ads/tiktok-terms";
import { isSoon, activeSoon } from "@/lib/platform/coming-soon";
import { can } from "@/lib/workspace/roles";

const tool = TIKTOK_ADS_WRITE_TOOLS[0];
const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 50_000, ...over });
const parse = (a: unknown) => tool.schema.parse(a);

const terms: TikTokCampaignTerms = {
  advertiserId: "7001",
  advertiserName: "Shop Ads",
  currency: "USD",
  timezone: "Asia/Baghdad",
  briefKey: "TT:pub1",
  objective: "VIDEO_VIEWS",
  objectiveLabel: "Video views",
  dailyMinor: 2500,
  days: 7,
  totalMinor: 17500,
  ...schedule(Date.UTC(2026, 11, 4, 10), 7),
  places: [{ label: "Erbil", id: "1001" }],
  droppedPlaces: [],
  ages: ["18-24"],
  ageGroups: ["AGE_18_24"],
  gender: "All",
  genderApi: "GENDER_UNLIMITED",
  interests: [],
  droppedInterests: [],
  identity: { type: "TT_USER", id: "id1", name: "myshop" },
  itemId: "7300000000000000001",
  via: "linked",
  post: { caption: "New bag", cover: null },
  shopName: "Bag Shop",
  planDailyIqd: 35_000,
};
const HASH = termsHash(terms);

beforeEach(() => {
  m.prepareTikTokCampaign.mockReset();
  m.createTikTokCampaign.mockReset();
  m.cache = { "TT:pub1": { at: "2026-12-04T10:00:00.000Z" }, "TT:old": { at: "2026-12-01T10:00:00.000Z" } };
  vi.stubEnv("TIKTOK_ADS_APP_ID", "app");
  vi.stubEnv("TIKTOK_ADS_SECRET", "sec");
  vi.stubEnv("TIKTOK_ADS_CREATE", "");
  vi.stubEnv("TIKTOK_ADS_CREATE_TENANTS", "t1");
});
afterEach(() => vi.unstubAllEnvs());

describe("create_tiktok_campaign", () => {
  it("is an owner-only shop tool that runs at once (it only ever creates a paused campaign)", () => {
    expect(tool).toMatchObject({ name: "create_tiktok_campaign", kinds: ["shop"], permission: "team", risk: "standing", long: true });
    expect(can("OWNER", tool.permission)).toBe(true);
    expect(can("ADMIN", tool.permission)).toBe(false);
    expect(decide({ risk: tool.risk, tainted: false })).toBe("run");
  });

  it("has no tool that switches a campaign on, changes or deletes one", () => {
    expect(TIKTOK_ADS_WRITE_TOOLS.map((t) => t.name)).toEqual(["create_tiktok_campaign"]);
    for (const t of TIKTOK_ADS_WRITE_TOOLS) expect(t.name).not.toMatch(/activate|enable|switch_on|turn_on|resume|update|delete/);
  });

  it("needs the budget and the days from the owner", () => {
    expect(() => parse({})).toThrow();
    expect(() => parse({ daily: 25 })).toThrow();
    expect(() => parse({ daily: 25, days: 31 })).toThrow();
    expect(() => parse({ daily: 25, days: 7, budget_total: 1 })).toThrow();
    expect(parse({ daily: 25, days: 7 })).toEqual({ daily: 25, days: 7 });
  });

  it("refuses with the gate off and for anyone but the owner, without asking TikTok", async () => {
    vi.stubEnv("TIKTOK_ADS_CREATE_TENANTS", "");
    await expect(tool.card(ctx(), parse({ daily: 25, days: 7 }))).rejects.toThrow(/coming soon/i);
    vi.stubEnv("TIKTOK_ADS_CREATE_TENANTS", "t1");
    await expect(tool.card(ctx({ role: "ADMIN" }), parse({ daily: 25, days: 7 }))).rejects.toBeInstanceOf(ToolRefusal);
    await expect(tool.execute(ctx({ role: "ADMIN" }), parse({ daily: 25, days: 7, plan: "TT:pub1", terms_hash: HASH }))).rejects.toBeInstanceOf(ToolRefusal);
    expect(m.prepareTikTokCampaign).not.toHaveBeenCalled();
    expect(m.createTikTokCampaign).not.toHaveBeenCalled();
  });

  it("refuses a budget over the maximum with the plain reason", async () => {
    m.prepareTikTokCampaign.mockResolvedValue({ ok: false, error: "above_max", info: { min: 20, max: 50, currency: "USD" } });
    await expect(tool.card(ctx(), parse({ daily: 500, days: 7 }))).rejects.toThrow("The most Gituas allows is $50 a day.");
  });

  it("shows the exact terms on the card and pins the plan and the hash of those terms", async () => {
    m.prepareTikTokCampaign.mockResolvedValue({ ok: true, terms, hash: HASH, form: {} });
    const card = await tool.card(ctx(), parse({ daily: 25, days: 7 }));
    // No plan named: the latest saved plan.
    expect(m.prepareTikTokCampaign).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25, days: 7 } }));
    expect(card.pin).toEqual({ plan: "TT:pub1", terms_hash: HASH });
    const text = JSON.stringify(card.lines);
    expect(text).toContain("$25 a day for 7 days");
    expect(text).toContain("$175");
    expect(text).toContain("Shop Ads (USD)");
    expect(text).toContain("paused");
    expect(() => parse({ daily: 25, days: 7, ...card.pin })).not.toThrow();
  });

  it("asks for the budget in US dollars", () => {
    expect(tool.description).toContain("daily budget in US dollars");
    expect(tool.description).not.toContain("account's currency");
    expect((tool.schema as unknown as { shape: { daily: { description?: string } } }).shape.daily.description).toContain("Budget a day in US dollars");
  });

  it("shows a dinar account's card in dollars, with the dinars TikTok gets", async () => {
    m.prepareTikTokCampaign.mockResolvedValue({ ok: true, terms: { ...terms, currency: "IQD", dailyMinor: 32_750, totalMinor: 229_250, dailyUsdCents: 2500, iqdPerUsd: 1310 }, hash: HASH, form: {} });
    const text = JSON.stringify((await tool.card(ctx(), parse({ daily: 25, days: 7 }))).lines);
    expect(text).toContain("$25 a day for 7 days");
    expect(text).toContain("$175");
    expect(text).toContain("32,750 IQD a day, 229,250 IQD in all (1 US dollar = 1,310 IQD)");
  });

  it("creates with the pinned plan and hash, once per thread and terms", async () => {
    m.createTikTokCampaign.mockResolvedValue({ ok: true, replay: false, row: { status: "CREATED", campaignId: "c1", adgroupId: "g1", adId: "a1", advertiserId: "7001" } });
    const args = parse({ daily: 25, days: 7, plan: "TT:pub1", terms_hash: HASH });
    const r = await tool.execute(ctx(), args);
    expect(r).toMatchObject({ ok: true, data: { status: "created_paused", campaign_id: "c1", ads_manager: "https://ads.tiktok.com/i18n/dashboard?aadvid=7001" } });
    expect(r.text).toMatch(/Created, paused/);
    const call = m.createTikTokCampaign.mock.calls[0][0];
    expect(call).toMatchObject({ tenantId: "t1", userId: "u1", briefKey: "TT:pub1", expectHash: HASH, edits: { daily: 25, days: 7 } });
    expect(call.idemKey).toMatch(/^chat:[0-9a-f]{64}$/);
    await tool.execute(ctx(), args);
    expect(m.createTikTokCampaign.mock.calls[1][0].idemKey).toBe(call.idemKey);
    await tool.execute(ctx({ threadId: "th2" }), args);
    expect(m.createTikTokCampaign.mock.calls[2][0].idemKey).not.toBe(call.idemKey);
  });

  it("creates nothing without the card's pinned hash, and says so when the terms changed", async () => {
    expect(await tool.execute(ctx(), parse({ daily: 25, days: 7 }))).toMatchObject({ ok: false });
    expect(m.createTikTokCampaign).not.toHaveBeenCalled();
    m.createTikTokCampaign.mockResolvedValue({ ok: false, error: "changed", fresh: {} });
    expect(await tool.execute(ctx(), parse({ daily: 25, days: 7, plan: "TT:pub1", terms_hash: HASH }))).toMatchObject({ ok: false, text: expect.stringMatching(/changed/) });
  });
});

describe("coming soon for TikTok campaigns", () => {
  it("ends for an allowlisted workspace through its facts, and for everyone with the switch", () => {
    expect(isSoon("tiktok_ads_create", {}, {})).toBe(true);
    expect(isSoon("tiktok_ads_create", {}, { tiktokAdsCreateAllowed: true })).toBe(false);
    expect(isSoon("tiktok_ads_create", { TIKTOK_ADS_APP_ID: "app", TIKTOK_ADS_SECRET: "sec", TIKTOK_ADS_CREATE: "1" }, {})).toBe(false);
    // The switch without the Ads app set up is still "coming soon" (every entry point refuses with "gate" then).
    expect(isSoon("tiktok_ads_create", { TIKTOK_ADS_CREATE: "1" }, {})).toBe(true);
    expect(activeSoon({}, { tiktokAdsCreateAllowed: true })).not.toContain("tiktok_ads_create");
  });
});
