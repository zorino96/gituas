import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fb = vi.hoisted(() => ({ loadFbCred: vi.fn() }));
vi.mock("@/lib/publishers/facebook", () => ({ FB_V: "https://graph.test/v25.0", loadFbCred: fb.loadFbCred }));

import { fetchPageInsights, fetchPageStats, insightsWindow, sumSeries } from "@/lib/publishers/facebook-engage";

const NOW = Date.UTC(2026, 11, 4, 15, 30) ; // 2026-12-04 15:30 UTC
const cred = (scopes: string[]) => ({ id: "c1", pageId: "P1", token: "tok", scopes });
const series = (name: string, values: unknown[]) => ({ data: [{ name, values: values.map((value) => ({ value })) }] });
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const bad = () => ({ ok: false, status: 400, json: async () => ({ error: { code: 100, message: "(#100) The value must be a valid insights metric" } }) });

let urls: string[];
function answer(by: Record<string, () => unknown>) {
  globalThis.fetch = vi.fn(async (url: string) => {
    urls.push(String(url));
    const metric = /metric=([a-z_]+)/.exec(String(url))?.[1] ?? "";
    return (by[metric] ?? bad)() as Response;
  }) as unknown as typeof fetch;
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  vi.resetAllMocks();
  urls = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("summing the daily series", () => {
  it("adds every day, plain numbers and object values", () => {
    expect(sumSeries([{ value: 3 }, { value: 4 }, { value: 5 }])).toBe(12);
    expect(sumSeries([{ value: { a: 1, b: 2 } }, { value: 4 }])).toBe(7);
    expect(sumSeries(undefined)).toBe(0);
  });

  it("never adds more days than the window, even if Graph answers one bucket too many", () => {
    expect(sumSeries([{ value: 100 }, { value: 1 }, { value: 2 }], 2)).toBe(3);
    expect(sumSeries([{ value: 1 }, { value: 2 }], 7)).toBe(3);
  });

  it("asks for the last N complete UTC days, the day in progress left out, capped at 90", () => {
    const w = insightsWindow(7, NOW);
    expect(w.until).toBe(Date.UTC(2026, 11, 4) / 1000);
    expect(w.until - w.since).toBe(7 * 86_400);
    expect(insightsWindow(500, NOW).days).toBe(90);
    expect(insightsWindow(0, NOW).days).toBe(1);
  });
});

describe("fetchPageInsights", () => {
  it("returns each metric summed over the window, not the last day", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["read_insights"]));
    answer({
      page_post_engagements: () => ok(series("page_post_engagements", [10, 20, 30, 0, 5, 5, 10])),
      page_views_total: () => ok(series("page_views_total", [1, 1, 1, 1, 1, 1, 1])),
      page_total_actions: () => ok(series("page_total_actions", [0, 2, 0, 0, 0, 0, 3])),
    });
    const r = await fetchPageInsights("t1", 7, NOW);
    expect(r).toEqual({
      ok: true,
      data: [
        { name: "page_post_engagements", value: 80 },
        { name: "page_views_total", value: 7 },
        { name: "page_total_actions", value: 5 },
      ],
    });
    const w = insightsWindow(7, NOW);
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      expect(u).toContain(`since=${w.since}`);
      expect(u).toContain(`until=${w.until}`);
      expect(u).toContain("period=day");
    }
  });

  it("lets one bad metric drop out without killing the others", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["read_insights"]));
    answer({
      page_post_engagements: () => ok(series("page_post_engagements", [4, 6])),
      page_views_total: () => bad(),
      page_total_actions: () => ok(series("page_total_actions", [2])),
    });
    const r = await fetchPageInsights("t1", 7, NOW);
    expect(r.ok).toBe(true);
    expect(r.data).toEqual([
      { name: "page_post_engagements", value: 10 },
      { name: "page_total_actions", value: 2 },
    ]);
  });

  it("fails only when every metric fails, and never echoes the token", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["read_insights"]));
    answer({});
    const r = await fetchPageInsights("t1", 7, NOW);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("FB page insights 400");
    expect(r.error).not.toContain("tok");
  });
});

describe("fetchPageStats: the read_insights gate", () => {
  it("makes no Graph call and says coming_soon when the Page was connected without read_insights", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["pages_show_list", "pages_read_engagement"]));
    answer({});
    expect(await fetchPageStats("t1", 7, NOW)).toEqual({ status: "coming_soon" });
    expect(urls).toHaveLength(0);
  });

  it("treats an old credential with no stored scopes as not granted", async () => {
    fb.loadFbCred.mockResolvedValue(cred([]));
    answer({});
    expect((await fetchPageStats("t1", 7, NOW)).status).toBe("coming_soon");
    expect(urls).toHaveLength(0);
  });

  it("reads the numbers when read_insights is stored", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["pages_show_list", "read_insights"]));
    answer({ page_post_engagements: () => ok(series("page_post_engagements", [1, 2, 3])) });
    const r = await fetchPageStats("t1", 28, NOW);
    expect(r).toEqual({ status: "ok", days: 28, metrics: [{ name: "page_post_engagements", value: 6 }] });
  });

  it("asks to reconnect (not coming_soon) for an old connection once INSIGHTS_FOR_ALL is on", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["pages_show_list"]));
    answer({});
    process.env.INSIGHTS_FOR_ALL = "1";
    try {
      expect(await fetchPageStats("t1", 7, NOW)).toEqual({ status: "reconnect" });
    } finally {
      delete process.env.INSIGHTS_FOR_ALL;
    }
    expect(urls).toHaveLength(0);
  });

  it("is an error, not a crash, when the credential lookup throws", async () => {
    fb.loadFbCred.mockRejectedValue(new Error("db down"));
    expect((await fetchPageStats("t1", 7, NOW)).status).toBe("error");
  });

  it("is an error (not coming_soon) when a granted Page's metrics all fail, or there is no Page", async () => {
    fb.loadFbCred.mockResolvedValue(cred(["read_insights"]));
    answer({});
    expect((await fetchPageStats("t1", 7, NOW)).status).toBe("error");
    fb.loadFbCred.mockResolvedValue(null);
    expect((await fetchPageStats("t1", 7, NOW)).status).toBe("error");
  });
});
