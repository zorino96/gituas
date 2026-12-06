import { afterEach, describe, expect, it, vi } from "vitest";

const cred = vi.hoisted(() => ({ value: { token: "IG_TOKEN", igUserId: "IG_USER" } as { token: string; igUserId: string } | null }));
vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => cred.value),
}));

import { fetchUserInsights } from "@/lib/publishers/instagram-engage";

type Call = { url: URL };

/** A fake Graph API: the account node says `followers`; insight calls get the replies below. */
function stubGraph(opts: { followers: number; profileTaps?: unknown; follows?: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => {
      const url = new URL(u);
      calls.push({ url });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.searchParams.has("fields")) return json({ followers_count: opts.followers, media_count: 7 });
      const metric = url.searchParams.get("metric") ?? "";
      if (metric === "reach") return json({ data: [] });
      if (metric === "profile_links_taps") return json({ data: opts.profileTaps ?? [] });
      if (metric === "follows_and_unfollows") return json({ data: opts.follows ?? [] });
      return json({ data: [] });
    }),
  );
  return calls;
}

const insightCalls = (calls: Call[], metric: string) => calls.filter((c) => c.url.searchParams.get("metric") === metric);

const profileTaps = [{ name: "profile_links_taps", total_value: { value: 5 } }];
const follows = [
  {
    name: "follows_and_unfollows",
    total_value: {
      breakdowns: [
        {
          dimension_keys: ["follow_type"],
          results: [
            { dimension_values: ["FOLLOW"], value: 12 },
            { dimension_values: ["UNFOLLOW"], value: 3 },
          ],
        },
      ],
    },
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
});

describe("fetchUserInsights (G-10 account insights)", () => {
  it("under 100 followers: follows_and_unfollows is not requested, profile link taps are asked as a 28-day total", async () => {
    const calls = stubGraph({ followers: 64, profileTaps: profileTaps });
    const r = await fetchUserInsights("T1");
    expect(insightCalls(calls, "follows_and_unfollows")).toHaveLength(0);
    const taps = insightCalls(calls, "profile_links_taps");
    expect(taps).toHaveLength(1);
    // total_value metrics: period=day with a 28-day since/until window (days_28 is for the older metrics only).
    expect(taps[0].url.searchParams.get("period")).toBe("day");
    expect(Number(taps[0].url.searchParams.get("until")) - Number(taps[0].url.searchParams.get("since"))).toBe(28 * 86_400);
    expect(taps[0].url.searchParams.get("metric_type")).toBe("total_value");
    expect(r).toEqual({
      ok: true,
      data: [
        { name: "followers", value: 64 },
        { name: "posts", value: 7 },
        { name: "profile_links_taps_28d", value: 5 },
      ],
    });
  });

  it("100 or more followers: follows and unfollows come from the follow_type breakdown", async () => {
    const calls = stubGraph({ followers: 834, profileTaps: profileTaps, follows });
    const r = await fetchUserInsights("T1");
    const f = insightCalls(calls, "follows_and_unfollows");
    expect(f).toHaveLength(1);
    expect(f[0].url.searchParams.get("breakdown")).toBe("follow_type");
    expect(f[0].url.searchParams.get("metric_type")).toBe("total_value");
    expect(r.ok).toBe(true);
    const names = (r.data ?? []).map((m) => `${m.name}=${m.value}`);
    expect(names).toContain("follows_28d=12");
    expect(names).toContain("unfollows_28d=3");
  });

  it("a total_value metric Meta returns no number for is left out, not shown as 0", async () => {
    stubGraph({ followers: 500, profileTaps: [{ name: "profile_links_taps", total_value: {} }], follows: [] });
    const r = await fetchUserInsights("T1");
    expect(r.ok).toBe(true);
    expect((r.data ?? []).map((m) => m.name)).not.toContain("profile_links_taps_28d");
    expect((r.data ?? []).map((m) => m.name)).not.toContain("follows_28d");
  });

  it("the existing reach tiles keep their names", async () => {
    const calls = stubGraph({ followers: 200 });
    await fetchUserInsights("T1");
    const reach = calls.filter((c) => c.url.searchParams.get("metric") === "reach").map((c) => c.url.searchParams.get("period"));
    expect(reach.sort()).toEqual(["days_28", "week"]);
  });
});
