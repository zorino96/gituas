import { afterEach, describe, expect, it, vi } from "vitest";

const cred = vi.hoisted(() => ({ value: { token: "IG_TOKEN", igUserId: "IG_USER" } as { token: string; igUserId: string } | null }));
vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => cred.value),
}));

import { AUDIENCE_MIN_FOLLOWERS, audienceFrom, breakdownFrom, fetchIgDemographics, regionName } from "@/lib/publishers/instagram-audience";

afterEach(() => {
  vi.unstubAllGlobals();
  cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
});

/** One Graph answer for a breakdown: rows of [key, count]. */
const answer = (rows: [string, number][]) => ({ data: [{ total_value: { breakdowns: [{ results: rows.map(([k, v]) => ({ dimension_values: [k], value: v })) }] } }] });

const rowsOf = (rows: [string, number][]) => rows.map(([key, value]) => ({ key, value }));

/** A fake Graph API keyed by "metric:breakdown". Anything not listed answers an empty data array. */
function stubGraph(replies: Record<string, unknown>) {
  const urls: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => {
      const url = new URL(u);
      urls.push(url);
      const key = `${url.searchParams.get("metric")}:${url.searchParams.get("breakdown")}`;
      return new Response(JSON.stringify(replies[key] ?? { data: [] }), { status: 200 });
    }),
  );
  return urls;
}

describe("breakdownFrom", () => {
  it("turns all four breakdowns into shares, countries biggest first and five at most", () => {
    const b = breakdownFrom(
      rowsOf([["25-34", 60], ["18-24", 40]]),
      rowsOf([["F", 75], ["M", 25]]),
      rowsOf([["Erbil, Erbil Governorate", 70], ["Duhok", 30]]),
      rowsOf([["IQ", 85], ["SY", 5], ["IR", 4], ["TR", 3], ["DE", 2], ["US", 1]]),
    );
    expect(b?.ages).toEqual([{ range: "18-24", share: 0.4 }, { range: "25-34", share: 0.6 }]);
    expect([b?.women, b?.men]).toEqual([0.75, 0.25]);
    expect(b?.cities[0]).toEqual({ name: "Erbil, Erbil Governorate", share: 0.7 });
    expect(b?.countries).toEqual([
      { code: "IQ", share: 0.85 },
      { code: "SY", share: 0.05 },
      { code: "IR", share: 0.04 },
      { code: "TR", share: 0.03 },
      { code: "DE", share: 0.02 },
    ]);
  });

  it("is null only when every breakdown is empty", () => {
    expect(breakdownFrom([], [], [], [])).toBeNull();
    expect(breakdownFrom([], [], [], rowsOf([["IQ", 3]]))).not.toBeNull();
  });

  it("keeps audienceFrom's three-breakdown shape unchanged for the boost settings", () => {
    const a = audienceFrom(rowsOf([["18-24", 1]]), rowsOf([["F", 1]]), rowsOf([["Duhok", 1]]));
    expect(a).toEqual({ ages: [{ range: "18-24", share: 1 }], women: 1, men: 0, cities: [{ name: "Duhok", share: 1 }] });
    expect(a).not.toHaveProperty("countries");
  });
});

describe("regionName", () => {
  it("names a country in the page language and falls back to the code", () => {
    expect(regionName("IQ", "en")).toBe("Iraq");
    expect(regionName("IQ", "ckb")).not.toBe("");
    expect(regionName("XX-NOT-A-LANGUAGE-TAG", "en")).toBe("XX-NOT-A-LANGUAGE-TAG");
  });
});

describe("fetchIgDemographics", () => {
  it("asks both audiences for age, gender, city and country over this month", async () => {
    const urls = stubGraph({});
    await fetchIgDemographics("t1");
    expect(urls).toHaveLength(8);
    for (const metric of ["follower_demographics", "engaged_audience_demographics"]) {
      const mine = urls.filter((u) => u.searchParams.get("metric") === metric);
      expect(mine.map((u) => u.searchParams.get("breakdown")).sort()).toEqual(["age", "city", "country", "gender"]);
      expect(new Set(mine.map((u) => u.searchParams.get("timeframe")))).toEqual(new Set(["this_month"]));
      expect(new Set(mine.map((u) => u.searchParams.get("metric_type")))).toEqual(new Set(["total_value"]));
    }
    expect(urls[0].pathname).toBe("/v1/IG_USER/insights");
  });

  it("returns the followers and the engaged audience when Meta answers", async () => {
    stubGraph({
      "follower_demographics:age": answer([["25-34", 60], ["18-24", 40]]),
      "follower_demographics:gender": answer([["F", 75], ["M", 25]]),
      "follower_demographics:city": answer([["Erbil", 100]]),
      "follower_demographics:country": answer([["IQ", 90], ["SY", 10]]),
      "engaged_audience_demographics:country": answer([["IQ", 1]]),
    });
    const d = await fetchIgDemographics("t1");
    expect(d.followers?.countries[0]).toEqual({ code: "IQ", share: 0.9 });
    expect(d.followers?.women).toBe(0.75);
    expect(d.engaged?.countries).toEqual([{ code: "IQ", share: 1 }]);
    expect(d.engaged?.ages).toEqual([]);
  });

  it("returns nothing below the follower minimum, where Meta answers with an error", async () => {
    expect(AUDIENCE_MIN_FOLLOWERS).toBe(100);
    stubGraph({
      "follower_demographics:age": { error: { message: "(#100) not enough followers" } },
      "follower_demographics:gender": { error: { message: "(#100) not enough followers" } },
      "follower_demographics:city": { error: { message: "(#100) not enough followers" } },
      "follower_demographics:country": { error: { message: "(#100) not enough followers" } },
    });
    expect(await fetchIgDemographics("t1")).toEqual({ followers: null, engaged: null });
  });

  it("returns nothing with no Instagram connection and never throws on a network failure", async () => {
    const urls = stubGraph({});
    cred.value = null;
    expect(await fetchIgDemographics("t1")).toEqual({ followers: null, engaged: null });
    expect(urls).toHaveLength(0);

    cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await fetchIgDemographics("t1")).toEqual({ followers: null, engaged: null });
  });
});
