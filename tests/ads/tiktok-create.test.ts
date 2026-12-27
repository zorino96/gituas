import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "TOKEN_never_shown_0123456789";

type Row = Record<string, unknown> & { id: string; tenantId: string; idemKey: string; createdAt: Date };
const m = vi.hoisted(() => ({
  rows: [] as Row[],
  count: 0,
  audits: [] as { action: string; metadata: unknown }[],
  cache: {} as Record<string, unknown>,
  status: { status: "PUBLISH_COMPLETE", publiclyAvailablePostId: "7300000000000000001" } as unknown,
}));

vi.mock("@/lib/db", () => {
  const pick = (where: { tenantId_idemKey: { tenantId: string; idemKey: string } }) =>
    m.rows.find((r) => r.tenantId === where.tenantId_idemKey.tenantId && r.idemKey === where.tenantId_idemKey.idemKey) ?? null;
  const db: Record<string, unknown> = {
      $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
      $executeRaw: vi.fn(async () => 1),
      oAuthCredential: {
        findFirst: vi.fn(async ({ where }: { where: { provider: string } }) =>
          where.provider === "TIKTOK_ADS" ? { providerAccountId: "7001", providerAccountName: "Shop Ads", tokenEncrypted: "enc" } : { providerAccountName: "myshop" },
        ),
      },
      tenant: { findUnique: vi.fn(async () => ({ name: "Bag Shop" })) },
      tikTokAdCampaign: {
        findUnique: vi.fn(async ({ where }: { where: { tenantId_idemKey: { tenantId: string; idemKey: string } } }) => pick(where)),
        count: vi.fn(async () => m.count),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          if (m.rows.some((r) => r.tenantId === data.tenantId && r.idemKey === data.idemKey)) throw Object.assign(new Error("unique"), { code: "P2002" });
          const row = { id: `row${m.rows.length + 1}`, tiktokCampaignId: null, tiktokAdgroupId: null, tiktokAdId: null, error: null, createdAt: new Date(), ...data } as unknown as Row;
          m.rows.push(row);
          return row;
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = m.rows.find((r) => r.id === where.id)!;
          Object.assign(row, data);
          return row;
        }),
        findMany: vi.fn(async () => m.rows),
      },
      auditLog: { create: vi.fn(async ({ data }: { data: { action: string; metadata: unknown } }) => m.audits.push({ action: data.action, metadata: data.metadata })) },
  };
  return { db };
});
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => TOKEN }));
vi.mock("@/lib/boost/cache", () => ({
  readBoostCache: async () => ({ day: "2026-12-04", used: 0, posts: {}, tiktok: m.cache }),
  baghdadDay: (now = Date.now()) => new Date(now + 3 * 3_600_000).toISOString().slice(0, 10),
}));
vi.mock("@/lib/publishers/tiktok", () => ({ fetchTikTokPostStatus: async () => m.status }));

import { createTikTokCampaign, prepareTikTokCampaign } from "@/lib/ads/tiktok-create";
import { createErrorText, termsLines } from "@/lib/ads/tiktok-create-view";
import { validateBrief } from "@/lib/ads/tiktok-brief";
import { clearTargetingCache } from "@/lib/ads/tiktok-targeting";
import { db } from "@/lib/db";

const v = validateBrief({ objective: "Video views", locations: ["Iraq"], ageBands: ["18-24", "25-34"], gender: "All", interests: ["Music"], dailyUsd: 27, days: 7, adText: "New bag", hashtags: [], reasons: [] });
if (!v.ok) throw new Error("brief");
const brief = { at: "2026-12-04T10:00:00.000Z", source: { kind: "post" as const, ref: "pub1" }, about: "", lang: "en", brief: v.brief, dropped: [] };
const NOW = Date.UTC(2026, 11, 4, 10, 0, 0);

type Answer = { code: number; message?: string; data?: unknown } | "timeout";
let answers: Record<string, Answer | Answer[]> = {};
const calls: { path: string; method: string; body: Record<string, unknown> | null; headers: Record<string, string> }[] = [];

const ok = (data: unknown): Answer => ({ code: 0, message: "OK", data });
function defaults(): Record<string, Answer | Answer[]> {
  return {
    "advertiser/info/": ok({ list: [{ currency: "USD", timezone: "Asia/Baghdad", status: "STATUS_ENABLE", name: "Shop Ads" }] }),
    "tool/region/": ok({ region_info: [{ location_id: "99237", name: "Iraq" }, { location_id: "1001", name: "Arbil", parent_id: "99237" }, { location_id: "1002", name: "Dahuk", parent_id: "99237" }] }),
    "tool/interest_category/": ok({ interest_categories: [{ interest_category_id: "25", interest_category_name: "Music" }] }),
    "identity/get/": ok({ identity_list: [{ identity_id: "id1", identity_type: "TT_USER", display_name: "myshop" }] }),
    "identity/video/info/": ok({ video_detail: { item_id: "7300000000000000001", text: "New bag" } }),
    "campaign/create/": ok({ campaign_id: "c1" }),
    "adgroup/create/": ok({ adgroup_id: "g1" }),
    "ad/create/": ok({ ad_ids: ["a1"] }),
    "campaign/get/": ok({ list: [{ operation_status: "DISABLE" }] }),
    "adgroup/get/": ok({ list: [{ operation_status: "DISABLE" }] }),
    "ad/get/": ok({ list: [{ operation_status: "DISABLE" }] }),
    "campaign/status/update/": ok({}),
  };
}

const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const u = new URL(url);
  const path = u.pathname.replace("/open_api/v1.3/", "");
  calls.push({ path, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers as Record<string, string> });
  let a = answers[path];
  if (Array.isArray(a)) a = a.length > 1 ? a.shift()! : a[0];
  if (!a) return new Response(JSON.stringify({ code: 40002, message: `no mock for ${path}` }));
  if (a === "timeout") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
  return new Response(JSON.stringify({ request_id: "r", ...a }));
});

const ENV = { TIKTOK_ADS_APP_ID: "app", TIKTOK_ADS_SECRET: "sec", TIKTOK_ADS_CREATE_TENANTS: "t1" };

beforeEach(() => {
  m.rows = [];
  m.count = 0;
  m.audits = [];
  m.cache = { "TT:pub1": brief };
  m.status = { status: "PUBLISH_COMPLETE", publiclyAvailablePostId: "7300000000000000001" };
  answers = defaults();
  calls.length = 0;
  fetchMock.mockClear();
  clearTargetingCache();
  vi.stubGlobal("fetch", fetchMock);
  for (const [k, val] of Object.entries(ENV)) vi.stubEnv(k, val);
  vi.stubEnv("TIKTOK_ADS_CREATE", "");
  vi.stubEnv("TIKTOK_ADS_MAX_DAILY", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const prep = async (edits = {}) => {
  const p = await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25, ...edits }, now: NOW });
  if (!p.ok) throw new Error(`prepare: ${p.error}`);
  return p;
};
const create = async (expectHash: string, over: { idemKey?: string; edits?: object } = {}) =>
  createTikTokCampaign({ tenantId: "t1", userId: "u1", idemKey: over.idemKey ?? "ui:n1", briefKey: "TT:pub1", edits: { daily: 25, ...(over.edits ?? {}) }, expectHash, now: NOW });
const creates = () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/create/"));

describe("TikTok campaign create (stage 2)", () => {
  it("refuses everything with the gate off: no TikTok call, no row", async () => {
    vi.stubEnv("TIKTOK_ADS_CREATE_TENANTS", "");
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1" })).toEqual({ ok: false, error: "gate" });
    expect(await create("0".repeat(64))).toEqual({ ok: false, error: "gate" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.rows).toHaveLength(0);
  });

  it("opens only for the workspaces in TIKTOK_ADS_CREATE_TENANTS", async () => {
    expect((await prepareTikTokCampaign({ tenantId: "t2", briefKey: "TT:pub1" })).ok).toBe(false);
    expect((await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", now: NOW })).ok).toBe(true);
  });

  it("prepares exact terms: USD, places as TikTok ids, the linked account's post, dates in UTC", async () => {
    const p = await prep();
    expect(p.terms).toMatchObject({
      currency: "USD",
      dailyMinor: 2500,
      dailyUsdCents: 2500,
      days: 7,
      totalMinor: 17500,
      objective: "VIDEO_VIEWS",
      places: [{ label: "Iraq", id: "99237" }],
      ageGroups: ["AGE_18_24", "AGE_25_34"],
      interests: [{ label: "Music", id: "25" }],
      identity: { type: "TT_USER", id: "id1" },
      itemId: "7300000000000000001",
      via: "linked",
      startUtc: "2026-12-04 21:00:00",
      endUtc: "2026-12-11 21:00:00",
    });
    expect(creates()).toHaveLength(0);
  });

  it("creates campaign, ad group and ad in order, all paused, with the confirmed total as lifetime budget", async () => {
    const p = await prep();
    calls.length = 0;
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: true, replay: false, row: { status: "CREATED", campaignId: "c1", adgroupId: "g1", adId: "a1" } });
    const order = calls.map((c) => c.path).filter((x) => !x.startsWith("tool/") && x !== "identity/get/" && x !== "identity/video/info/");
    expect(order).toEqual(["advertiser/info/", "campaign/create/", "adgroup/create/", "ad/create/", "campaign/get/", "adgroup/get/", "ad/get/"]);
    for (const c of creates()) {
      const statuses = [c.body?.operation_status, ...((c.body?.creatives as Record<string, unknown>[] | undefined) ?? []).map((x) => x.operation_status)].filter(Boolean);
      expect(statuses.length).toBeGreaterThan(0);
      for (const s of statuses) expect(s).toBe("DISABLE");
    }
    const g = calls.find((c) => c.path === "adgroup/create/")!.body!;
    expect(g).toMatchObject({ budget_mode: "BUDGET_MODE_TOTAL", budget: 175, schedule_start_time: "2026-12-04 21:00:00", schedule_end_time: "2026-12-11 21:00:00", campaign_id: "c1" });
    for (const c of calls) {
      expect(c.headers["Access-Token"]).toBe(TOKEN);
      expect(c.headers).not.toHaveProperty("Authorization");
    }
    expect(m.audits.map((a) => a.action)).toEqual(["ads.tiktok_campaign_created"]);
  });

  it("writes the row before the first create call, and a second click with the same key returns it without calling TikTok", async () => {
    const p = await prep();
    await create(p.hash);
    const createRow = vi.mocked(db.tikTokAdCampaign.create).mock.invocationCallOrder[0];
    const firstCreate = fetchMock.mock.calls.findIndex(([url]) => String(url).includes("campaign/create"));
    expect(createRow).toBeLessThan(fetchMock.mock.invocationCallOrder[firstCreate]);
    fetchMock.mockClear();
    const again = await create(p.hash);
    expect(again).toMatchObject({ ok: true, replay: true, row: { campaignId: "c1" } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.rows).toHaveLength(1);
  });

  it("deletes the empty campaign when the ad group fails (FAILED), and leaves it PARTIAL when even that fails", async () => {
    answers["adgroup/create/"] = { code: 40002, message: "Budget must be at least 20" };
    const p = await prep();
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: false, error: "budget", row: { status: "FAILED", campaignId: "c1" } });
    expect(calls.find((c) => c.path === "campaign/status/update/")?.body).toMatchObject({ campaign_ids: ["c1"], operation_status: "DELETE" });

    answers["campaign/status/update/"] = { code: 50000, message: "System error" };
    const r2 = await create(p.hash, { idemKey: "ui:n2" });
    expect(r2).toMatchObject({ ok: false, error: "budget", row: { status: "PARTIAL", campaignId: "c1" } });
    expect(m.audits.map((a) => a.action)).toEqual(["ads.tiktok_campaign_failed", "ads.tiktok_campaign_partial"]);
  });

  it("cleans up when the ad fails too", async () => {
    answers["ad/create/"] = { code: 40002, message: "tiktok_item_id is not authorized" };
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: false, error: "identity", row: { status: "FAILED" } });
    expect(calls.some((c) => c.path === "campaign/status/update/" && c.body?.operation_status === "DELETE")).toBe(true);
  });

  it("switches the campaign off at once when a level reads back as on", async () => {
    answers["adgroup/get/"] = ok({ list: [{ operation_status: "ENABLE" }] });
    const p = await prep();
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: true, forcedOff: true });
    expect(calls.find((c) => c.path === "campaign/status/update/")?.body).toMatchObject({ campaign_ids: ["c1"], operation_status: "DISABLE" });
    expect(m.audits.map((a) => a.action)).toContain("ads.tiktok_campaign_forced_off");
  });

  it("retries a timed-out create once with the same request id, and reports PARTIAL when still unsure", async () => {
    answers["campaign/create/"] = ["timeout", "timeout"];
    const p = await prep();
    const r = await create(p.hash);
    const sent = calls.filter((c) => c.path === "campaign/create/");
    expect(sent).toHaveLength(2);
    expect(sent[0].body?.request_id).toBe(sent[1].body?.request_id);
    expect(r).toMatchObject({ ok: false, error: "unsure", row: { status: "PARTIAL" } });
  });

  it("refuses an ad account that is neither USD nor IQD before creating anything", async () => {
    answers["advertiser/info/"] = ok({ list: [{ currency: "EUR", status: "STATUS_ENABLE", name: "x" }] });
    const p = await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25 }, now: NOW });
    expect(p).toMatchObject({ ok: false, error: "currency", info: { currency: "EUR" } });
    expect(p.ok ? "" : createErrorText("en", p.error, p.info)).toBe("Your ad account uses EUR. Gituas can create campaigns only for US dollar (USD) or Iraqi dinar (IQD) accounts.");
    expect(await create("0".repeat(64))).toMatchObject({ ok: false, error: "currency" });
    expect(creates()).toHaveLength(0);
  });

  it("returns new terms instead of creating when they changed since the confirmation", async () => {
    const p = await prep();
    answers["tool/region/"] = ok({ region_info: [{ location_id: "99238", name: "Iraq", parent_id: "0", level: "COUNTRY" }] });
    clearTargetingCache();
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: false, error: "changed" });
    expect(r.ok ? null : r.fresh?.terms.places).toEqual([{ label: "Iraq", id: "99238" }]);
    expect(creates()).toHaveLength(0);
    expect(m.rows).toHaveLength(0);
  });

  it("refuses an ad account whose currency or status TikTok left out, instead of assuming USD", async () => {
    answers["advertiser/info/"] = ok({ list: [{ status: "STATUS_ENABLE", name: "x" }] });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25 }, now: NOW })).toMatchObject({ ok: false, error: "currency" });
    answers["advertiser/info/"] = ok({ list: [{ currency: "USD", name: "x" }] });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25 }, now: NOW })).toMatchObject({ ok: false, error: "account_inactive" });
    expect(creates()).toHaveLength(0);
  });

  it("refuses a cleared daily budget instead of putting the plan's back", async () => {
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: Number.NaN }, now: NOW })).toMatchObject({ ok: false, error: "invalid" });
  });

  it("counts the dates in the ad account's own time zone", async () => {
    answers["advertiser/info/"] = ok({ list: [{ currency: "USD", timezone: "Etc/GMT", display_timezone: "Asia/Dubai", status: "STATUS_ENABLE", name: "x" }] });
    const p = await prep();
    expect(p.terms).toMatchObject({ zone: "Asia/Dubai", startUtc: "2026-12-04 20:00:00", endUtc: "2026-12-11 20:00:00", startDay: "2026-12-05", endDay: "2026-12-11" });
  });

  it("deletes the campaign (FAILED) when an unsure ad group step is followed by a good delete", async () => {
    answers["adgroup/create/"] = ["timeout", "timeout"];
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: false, error: "unsure", row: { status: "FAILED", campaignId: "c1" } });
    expect(m.audits.map((a) => a.action)).toEqual(["ads.tiktok_campaign_failed"]);
  });

  it("treats an ad answer without an ad id as a failed ad step, never CREATED", async () => {
    answers["ad/create/"] = ok({ ad_ids: [] });
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: false, row: { status: "FAILED", campaignId: "c1" } });
    expect(calls.some((c) => c.path === "campaign/status/update/" && c.body?.operation_status === "DELETE")).toBe(true);
  });

  it("marks the row PARTIAL (still on) when switching a read-back level off fails", async () => {
    answers["ad/get/"] = ok({ list: [{ operation_status: "ENABLE" }] });
    answers["campaign/status/update/"] = { code: 50000, message: "System error" };
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: false, error: "still_on", row: { status: "PARTIAL", campaignId: "c1", adId: "a1" } });
    expect(m.audits.map((a) => a.action)).toEqual(["ads.tiktok_campaign_still_on"]);
  });

  it("records a read-back that could not run as unverified", async () => {
    answers["campaign/get/"] = { code: 50000, message: "System error" };
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: true, row: { status: "CREATED" } });
    expect(m.audits[0]).toMatchObject({ action: "ads.tiktok_campaign_created", metadata: { readBack: "unverified" } });
  });

  it("starts a fresh attempt for a key whose earlier attempt FAILED, and still replays a CREATED one", async () => {
    answers["campaign/create/"] = [{ code: 40100, message: "Too many requests" }, ok({ campaign_id: "c1" })];
    const p = await prep();
    expect(await create(p.hash, { idemKey: "chat:k" })).toMatchObject({ ok: false, row: { status: "FAILED" } });
    expect(await create(p.hash, { idemKey: "chat:k" })).toMatchObject({ ok: true, replay: false, row: { status: "CREATED" } });
    expect(await create(p.hash, { idemKey: "chat:k" })).toMatchObject({ ok: true, replay: true });
    expect(m.rows.map((r) => r.idemKey)).toEqual(["retired:row1", "chat:k"]);
  });

  it("checks the day's cap again inside the locked insert", async () => {
    vi.mocked(db.tikTokAdCampaign.count).mockResolvedValueOnce(4).mockResolvedValueOnce(5);
    const p = await prep();
    expect(await create(p.hash)).toMatchObject({ ok: false, error: "attempts", info: { max: 5 } });
    expect(m.rows).toHaveLength(0);
    expect(creates()).toHaveLength(0);
  });

  it("refuses the sixth attempt of the day", async () => {
    m.count = 5;
    expect(await create("0".repeat(64))).toMatchObject({ ok: false, error: "attempts", info: { max: 5 } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses budgets under TikTok's minimum and over Gituas' maximum", async () => {
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 10 }, now: NOW })).toMatchObject({ ok: false, error: "below_min", info: { min: 20 } });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 500 }, now: NOW })).toMatchObject({ ok: false, error: "above_max", info: { max: 50 } });
  });

  it("asks for a Spark ad code when no linked account owns the post, and takes the code's post", async () => {
    answers["identity/get/"] = ok({ identity_list: [] });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25 }, now: NOW })).toMatchObject({ ok: false, error: "need_code" });
    answers["tt_video/authorize/"] = ok({});
    answers["tt_video/info/"] = ok({ item_info: { item_id: "7300000000000000009", text: "Other" }, user_info: { identity_id: "auth1", display_name: "myshop" }, auth_info: { auth_end_time: "2027-01-30 00:00:00" } });
    const p = await prep({ adCode: "#abcDEFghi123" });
    expect(p.terms).toMatchObject({ via: "code", itemId: "7300000000000000009", identity: { type: "AUTH_CODE", id: "auth1" } });
    answers["tt_video/info/"] = ok({ item_info: { item_id: "7300000000000000009" }, user_info: { identity_id: "auth1" }, auth_info: { auth_end_time: "2026-12-08 00:00:00" } });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25, adCode: "#abcDEFghi123" }, now: NOW })).toMatchObject({ ok: false, error: "code_expires", info: { date: "2026-12-08", days: 7 } });
  });

  it("runs a plan saved with Iraqi cities in all of Iraq: TikTok offers no city there", async () => {
    m.cache = { "TT:pub1": { ...brief, brief: { ...brief.brief, locations: ["Erbil", "Sulaymaniyah"] } } };
    const p = await prep();
    expect(p.form.places).toEqual(["Iraq"]);
    expect(p.terms).toMatchObject({ places: [{ label: "Iraq", id: "99237" }], droppedPlaces: [] });
  });

  it("refuses a Traffic plan with a goal picker", async () => {
    m.cache = { "TT:pub1": { ...brief, brief: { ...brief.brief, objective: "Traffic" } } };
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", now: NOW })).toMatchObject({ ok: false, error: "traffic", form: { objective: "Traffic" } });
    // A dinar account's rate comes with the form already here, so the goal picker shows the dinar hint too.
    const dollars = answers["advertiser/info/"];
    answers["advertiser/info/"] = ok({ list: [{ currency: "IQD", timezone: "Asia/Baghdad", status: "STATUS_ENABLE", name: "Shop Ads" }] });
    expect(await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", now: NOW })).toMatchObject({ ok: false, error: "traffic", form: { currency: "USD", iqdPerUsd: 1310 } });
    answers["advertiser/info/"] = dollars;
    expect((await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 25, objective: "Reach" }, now: NOW })).ok).toBe(true);
  });

  it("never stores or returns the token, even when TikTok's message carries it", async () => {
    answers["campaign/create/"] = { code: 40002, message: `invalid token ${TOKEN}` };
    const p = await prep();
    const r = await create(p.hash);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(JSON.stringify(m.rows)).not.toContain(TOKEN);
    expect(JSON.stringify(m.audits)).not.toContain(TOKEN);
  });

  it("has words for every error kind in Sorani, Arabic and English", () => {
    const kinds = ["gate", "not_connected", "no_plan", "account_inactive", "currency", "traffic", "invalid", "below_min", "above_max", "days", "no_places", "no_ages", "need_code", "bad_code", "code_expires", "not_on_account", "choose_identity", "post_private", "attempts", "changed", "unsure", "token", "permission", "budget", "targeting", "identity", "rate", "server", "other"] as const;
    for (const lang of ["ckb", "ar", "en"] as const) for (const k of kinds) expect(createErrorText(lang, k, { min: 20, max: 50, currency: "USD", date: "2026-12-08", days: 7, message: "x" }).length, `${lang} ${k}`).toBeGreaterThan(5);
    expect(createErrorText("en", "below_min", { min: 20, currency: "USD" })).toBe("TikTok needs at least $20 a day.");
  });
});

describe("an ad account billed in Iraqi dinar", () => {
  beforeEach(() => {
    answers["advertiser/info/"] = ok({ list: [{ currency: "IQD", timezone: "Asia/Baghdad", status: "STATUS_ENABLE", name: "Shop Ads" }] });
  });

  it("takes the budget in dollars and prepares the terms in whole dinars", async () => {
    const p = await prep();
    expect(p.terms).toMatchObject({ currency: "IQD", dailyMinor: 32_750, totalMinor: 229_250, dailyUsdCents: 2500, iqdPerUsd: 1310 });
    expect(p.form).toMatchObject({ daily: 25, currency: "USD", iqdPerUsd: 1310 });
    expect(creates()).toHaveLength(0);
  });

  it("sends TikTok exactly the confirmed dinar total as the ad group's budget", async () => {
    const p = await prep();
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: true, row: { currency: "IQD", dailyMinor: 32_750, totalMinor: 229_250, dailyUsdCents: 2500 } });
    expect(calls.find((c) => c.path === "adgroup/create/")!.body).toStrictEqual({
      advertiser_id: "7001",
      campaign_id: "c1",
      adgroup_name: "Gituas · 2026-12-05",
      placement_type: "PLACEMENT_TYPE_NORMAL",
      placements: ["PLACEMENT_TIKTOK"],
      location_ids: ["99237"],
      age_groups: ["AGE_18_24", "AGE_25_34"],
      gender: "GENDER_UNLIMITED",
      interest_category_ids: ["25"],
      budget_mode: "BUDGET_MODE_TOTAL",
      budget: 229_250,
      schedule_type: "SCHEDULE_START_END",
      schedule_start_time: "2026-12-04 21:00:00",
      schedule_end_time: "2026-12-11 21:00:00",
      optimization_goal: "ENGAGED_VIEW",
      billing_event: "CPV",
      bid_type: "BID_TYPE_NO_BID",
      pacing: "PACING_MODE_SMOOTH",
      operation_status: "DISABLE",
      request_id: expect.stringMatching(/^\d{16}$/),
    });
  });

  it("asks for a new confirmation when the dinar rate changed", async () => {
    const p = await prep();
    vi.stubEnv("TIKTOK_ADS_IQD_PER_USD", "1400");
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: false, error: "changed" });
    expect(r.ok ? null : r.fresh?.terms).toMatchObject({ dailyMinor: 35_000, totalMinor: 245_000, iqdPerUsd: 1400 });
    expect(creates()).toHaveLength(0);
    expect(m.rows).toHaveLength(0);
  });

  it("states the limits in dollars", async () => {
    const low = await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", edits: { daily: 10 }, now: NOW });
    expect(low).toMatchObject({ ok: false, error: "below_min", info: { min: 20, currency: "USD" }, form: { daily: 10, iqdPerUsd: 1310 } });
    expect(low.ok ? "" : createErrorText("en", low.error, low.info)).toBe("TikTok needs at least $20 a day.");
  });

  it("starts an old saved plan (dinar only) in dollars", async () => {
    const old = { ...brief.brief, dailyMinor: 40_000, totalMinor: 280_000 };
    delete old.dailyUsd;
    m.cache = { "TT:pub1": { ...brief, brief: old } };
    // The plan's own dollars do not move with the rate TikTok is paid at.
    vi.stubEnv("TIKTOK_ADS_IQD_PER_USD", "1000");
    const p = await prepareTikTokCampaign({ tenantId: "t1", briefKey: "TT:pub1", now: NOW });
    if (!p.ok) throw new Error(p.error);
    expect(p.form).toMatchObject({ daily: 31, currency: "USD", iqdPerUsd: 1000 });
    expect(p.terms).toMatchObject({ dailyUsdCents: 3100, dailyMinor: 31_000, planDailyIqd: 40_000 });
    expect(termsLines(p.terms, "en").map((l) => l.value)).toContain("The plan suggested about $31 a day.");
  });

  it("says to raise the daily budget when TikTok refuses the dinar amount", async () => {
    answers["adgroup/create/"] = { code: 40002, message: "The budget must be no less than 40000 IQD" };
    const p = await prep();
    const r = await create(p.hash);
    expect(r).toMatchObject({ ok: false, error: "budget", row: { status: "FAILED" } });
    expect(r.ok ? "" : createErrorText("en", r.error, r.info)).toBe("TikTok did not accept the budget. Raise the daily budget.");
  });

  it("adds no dinar to a dollar account's terms or form", async () => {
    answers["advertiser/info/"] = ok({ list: [{ currency: "USD", timezone: "Asia/Baghdad", status: "STATUS_ENABLE", name: "Shop Ads" }] });
    const p = await prep();
    expect(p.terms.iqdPerUsd).toBeUndefined();
    expect(p.form.iqdPerUsd).toBeUndefined();
  });
});
