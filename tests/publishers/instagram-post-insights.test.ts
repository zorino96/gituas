import { afterEach, describe, expect, it, vi } from "vitest";

const cred = vi.hoisted(() => ({ value: { token: "IG_TOKEN", igUserId: "IG_USER" } as { token: string; igUserId: string } | null }));
vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => cred.value),
}));

import { fetchPostPerformance, metricsFor, parseMetrics, postKind, CORE_METRICS } from "@/lib/publishers/instagram-post-insights";

afterEach(() => {
  vi.unstubAllGlobals();
  cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
});

const row = (name: string, value: number) => ({ name, values: [{ value }] });

describe("postKind and metricsFor", () => {
  it("tells feed, reel, carousel and story apart", () => {
    expect(postKind({ media_type: "IMAGE", media_product_type: "FEED" })).toBe("feed");
    expect(postKind({ media_type: "VIDEO", media_product_type: "REELS" })).toBe("reel");
    expect(postKind({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" })).toBe("carousel");
    expect(postKind({ media_type: "VIDEO", media_product_type: "STORY" })).toBe("story");
    expect(postKind({ media_type: "IMAGE" })).toBe("feed");
  });

  it("never asks for the deprecated impressions or plays, and gives carousels no metrics", () => {
    for (const k of ["feed", "reel"] as const) {
      const m = metricsFor(k) ?? [];
      expect(m).toContain("views");
      expect(m).not.toContain("impressions");
      expect(m).not.toContain("plays");
    }
    expect(metricsFor("reel")).toContain("ig_reels_avg_watch_time");
    expect(metricsFor("reel")).not.toContain("profile_visits");
    expect(metricsFor("feed")).toContain("profile_visits");
    expect(metricsFor("carousel")).toBeNull();
    expect(metricsFor("story")).toBeNull();
  });
});

describe("parseMetrics", () => {
  it("reads values, converts reel watch time to seconds and skips missing numbers", () => {
    const m = parseMetrics({ data: [row("views", 120), row("reach", 90), row("ig_reels_avg_watch_time", 4350), { name: "saved", values: [] }] });
    expect(m).toEqual({ views: 120, reach: 90, avg_watch_seconds: 4.4 });
    expect(m.saved).toBeUndefined();
  });
  it("keeps a real zero and ignores unknown metrics", () => {
    expect(parseMetrics({ data: [row("shares", 0), row("impressions", 5)] })).toEqual({ shares: 0 });
    expect(parseMetrics(null)).toEqual({});
  });
});

describe("fetchPostPerformance", () => {
  function stub(insights: (id: string, metric: string) => Response) {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        calls.push(u);
        const url = new URL(u);
        if (url.pathname.endsWith("/media")) {
          return new Response(
            JSON.stringify({
              data: [
                { id: "1", caption: "a", media_type: "IMAGE", media_product_type: "FEED", media_url: "https://x/1.jpg", timestamp: "2026-12-01T10:00:00+0000" },
                { id: "2", caption: "b", media_type: "VIDEO", media_product_type: "REELS", thumbnail_url: "https://x/2.jpg" },
                { id: "3", caption: "c", media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" },
              ],
            }),
            { status: 200 },
          );
        }
        const id = url.pathname.split("/")[2];
        return insights(id, url.searchParams.get("metric") ?? "");
      }),
    );
    return calls;
  }

  it("reads each post, marks carousels not available and makes no insight call for them", async () => {
    const calls = stub((id) => new Response(JSON.stringify({ data: [row("views", id === "1" ? 50 : 700), row("saved", 3)] }), { status: 200 }));
    const r = await fetchPostPerformance("t1");
    expect(r.ok).toBe(true);
    const [a, b, c] = r.data!;
    expect(a).toMatchObject({ id: "1", kind: "feed", status: "ok", thumbnailUrl: "https://x/1.jpg", metrics: { views: 50, saved: 3 } });
    expect(b).toMatchObject({ kind: "reel", status: "ok", metrics: { views: 700 } });
    expect(c).toMatchObject({ kind: "carousel", status: "carousel", metrics: {} });
    expect(calls.filter((u) => u.includes("/3/insights"))).toHaveLength(0);
    expect(calls.some((u) => u.includes("impressions") || u.includes("plays"))).toBe(false);
  });

  it("retries a post that rejects the full list with the core metrics, and marks it failed if that fails too", async () => {
    stub((id, metric) => {
      if (id === "2") return new Response(JSON.stringify({ error: { message: "nope" } }), { status: 400 });
      if (metric === CORE_METRICS.join(",")) return new Response(JSON.stringify({ data: [row("views", 9)] }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: "bad metric" } }), { status: 400 });
    });
    const r = await fetchPostPerformance("t1");
    expect(r.data![0]).toMatchObject({ status: "ok", metrics: { views: 9 } });
    expect(r.data![1]).toMatchObject({ status: "failed", metrics: {} });
  });

  it("is not ok when Instagram is not connected", async () => {
    cred.value = null;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const r = await fetchPostPerformance("t1");
    expect(r.ok).toBe(false);
  });
});
