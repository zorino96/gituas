import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  db: {
    auditLog: { findMany: vi.fn() },
    oAuthCredential: { findMany: vi.fn() },
    tenant: { findUnique: vi.fn() },
    brandKit: { findUnique: vi.fn() },
    audienceInsight: { findUnique: vi.fn() },
  },
  cache: { read: vi.fn(), write: vi.fn(), allowance: vi.fn() },
  completeJson: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: m.completeJson }));
vi.mock("@/lib/ai/for-store", () => ({ aiForTenant: async () => ({ tier: "haiku", meter: { scope: "t1" } }) }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], products: [], cities: ["erbil"] }) }));
vi.mock("@/lib/boost/cache", async (orig) => ({ ...(await orig<typeof import("@/lib/boost/cache")>()), readBoostCache: m.cache.read, writeBoostCache: m.cache.write, dailyAllowance: m.cache.allowance }));

import { listPublishedTikTok, runTikTokBrief } from "@/lib/ads/tiktok-boost";

const reply = { objective: "Reach", locations: ["Erbil"], ageBands: ["18-24"], gender: "All", interests: [], dailyUsd: 30, days: 3, adText: "ad", hashtags: [], reasons: [] };
const audit = (publishId: string, at = "2026-12-03T09:00:00.000Z") => ({ createdAt: new Date(at), metadata: { target: "TT", publishId } });
const day = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);

beforeEach(() => {
  for (const g of [m.db.auditLog, m.db.oAuthCredential, m.db.tenant, m.db.brandKit, m.db.audienceInsight]) for (const f of Object.values(g)) (f as ReturnType<typeof vi.fn>).mockReset();
  m.cache.read.mockReset();
  m.cache.write.mockReset();
  m.cache.allowance.mockReset();
  m.completeJson.mockReset();
  m.db.auditLog.findMany.mockResolvedValue([audit("p1"), audit("p1"), audit("p2", "2026-12-02T09:00:00.000Z")]);
  m.db.oAuthCredential.findMany.mockResolvedValue([]);
  m.db.tenant.findUnique.mockResolvedValue({ name: "Shop" });
  m.db.brandKit.findUnique.mockResolvedValue(null);
  m.db.audienceInsight.findUnique.mockResolvedValue(null);
  m.cache.read.mockResolvedValue({ day: day(), used: 0, posts: {}, tiktok: {} });
  m.cache.allowance.mockResolvedValue(4);
  m.completeJson.mockImplementation(async (_call: unknown, validate: (d: unknown) => unknown) => ({ data: validate(reply), model: "x" }));
});

describe("the TikTok posts Gituas published", () => {
  it("come from this workspace's publish records, newest first, each once", async () => {
    const posts = await listPublishedTikTok("t1");
    expect(posts.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(m.db.auditLog.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", action: "app.publish", metadata: { path: ["target"], equals: "TT" } });
  });
});

describe("runTikTokBrief", () => {
  it("counts a new plan against the day's allowance and saves it", async () => {
    const r = await runTikTokBrief({ tenantId: "t1", lang: "en", link: "https://www.tiktok.com/@a/video/99", about: "a bag" });
    expect(r).toMatchObject({ ok: true, key: "TT:99", cached: false, left: 3 });
    const written = m.cache.write.mock.calls[0][1];
    expect(written.used).toBe(1);
    expect(written.tiktok["TT:99"]).toMatchObject({ about: "a bag", lang: "en", source: { kind: "link", ref: "https://www.tiktok.com/@a/video/99" } });
    // The AI is told the ad text language and given the catalogue only.
    expect(m.completeJson.mock.calls[0][0].system).toContain("in English");
    expect(m.completeJson.mock.calls[0][0].system).toContain('"Community interaction"');
    // The budget is asked and kept in dollars; the dinar fields are still filled for saved plans and /mcp.
    expect(m.completeJson.mock.calls[0][0].system).toContain("dailyUsd: a daily budget in US dollars, a whole number from 25 to 50");
    expect(m.completeJson.mock.calls[0][0].system).toContain('write any amount of money only in US dollars');
    expect(m.completeJson.mock.calls[0][0].system).toContain('"dailyUsd":0');
    expect(m.completeJson.mock.calls[0][0].system).not.toContain("dailyIqd");
    expect(written.tiktok["TT:99"].brief).toMatchObject({ dailyUsd: 30, dailyMinor: 39_300, totalMinor: 117_900 });
  });

  it("returns a plan from the last hours for the same post, words and language for free", async () => {
    const saved = { at: new Date().toISOString(), source: { kind: "link", ref: "https://www.tiktok.com/@a/video/99" }, about: "a bag", lang: "en", brief: {}, dropped: [] };
    m.cache.read.mockResolvedValue({ day: day(), used: 2, posts: {}, tiktok: { "TT:99": saved } });
    const r = await runTikTokBrief({ tenantId: "t1", lang: "en", link: "https://www.tiktok.com/@a/video/99?x=1", about: "a bag" });
    expect(r).toMatchObject({ ok: true, cached: true, left: 2 });
    expect(m.completeJson).not.toHaveBeenCalled();
    expect(m.cache.write).not.toHaveBeenCalled();
    // Another language is a new plan.
    const again = await runTikTokBrief({ tenantId: "t1", lang: "ar", link: "https://www.tiktok.com/@a/video/99", about: "a bag" });
    expect(again).toMatchObject({ ok: true, cached: false });
  });

  it("stops when the day's allowance is used", async () => {
    m.cache.read.mockResolvedValue({ day: day(), used: 4, posts: {}, tiktok: {} });
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en", link: "https://www.tiktok.com/@a/video/5" })).toEqual({ ok: false, error: "limit" });
    expect(m.completeJson).not.toHaveBeenCalled();
  });

  it("accepts a published post only when it is one of this workspace's", async () => {
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en", post: "someone-elses" })).toEqual({ ok: false, error: "not_found" });
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en", post: "p2" })).toMatchObject({ ok: true, key: "TT:p2" });
  });

  it("refuses a missing or wrong link and says when the AI could not answer, counting nothing", async () => {
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en" })).toEqual({ ok: false, error: "need_input" });
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en", link: "https://example.com/x" })).toEqual({ ok: false, error: "invalid" });
    m.completeJson.mockRejectedValue(new Error("down"));
    expect(await runTikTokBrief({ tenantId: "t1", lang: "en", link: "https://www.tiktok.com/@a/video/7" })).toEqual({ ok: false, error: "ai" });
    expect(m.cache.write).not.toHaveBeenCalled();
  });
});
