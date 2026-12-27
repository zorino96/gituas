// TikTok Ads stage 2: from a saved AI plan, Gituas creates the campaign, ad group and ad at TikTok, ALL PAUSED (operation_status
// DISABLE). Nothing here can switch anything on: the owner does that in TikTok Ads Manager, where the payment method is theirs.
//
//   prepareTikTokCampaign  reads only (ad account, linked TikTok account, post, place and interest ids) and returns the exact terms
//                          the confirm screen and the chat card show, plus their hash.
//   createTikTokCampaign   recomputes the terms, refuses when they differ from what was confirmed, writes the row BEFORE the first
//                          TikTok call (a second click with the same key gets that row back), then creates, cleans up on a partial
//                          failure, and reads the result back to be sure everything is paused.
//
// Read docs/tiktok-ads-2/PLAN.md first. The token is never logged, stored in an error or returned.

import { db } from "@/lib/db";
import { readBoostCache, baghdadDay, type SavedTikTokBrief } from "@/lib/boost/cache";
import { fetchTikTokPostStatus } from "@/lib/publishers/tiktok";
import { loadAdsCred, reqId, ttGet, ttPost, type AdsCred, type ApiErrorKind, type ApiResult } from "./tiktok-api";
import { dailyIqd, parseTikTokPostUrl, planDailyUsd } from "./tiktok-brief";
import { AGE_BANDS, GENDERS, LOCATIONS, OBJECTIVES, itemOf } from "./tiktok-catalogue";
import { tiktokAdsCreateAllowed } from "./tiktok-config";
import { cleanCode, loadIdentities, loadPostOf, pickIdentity, useCode, type LinkedIdentity } from "./tiktok-identity";
import { ATTEMPTS_PER_DAY, checkBudget, iqdPerUsd, startDailyUsd } from "./tiktok-limits";
import { loadInterests, loadRegions, matchInterests, matchPlaces } from "./tiktok-targeting";
import { CREATE_OBJECTIVES, DEFAULT_ZONE, adBody, adgroupBody, campaignBody, schedule, termsHash, validZone, type CreateObjective, type TikTokCampaignTerms } from "./tiktok-terms";

export type CreateError =
  | "gate"
  | "not_connected"
  | "no_plan"
  | "account_inactive"
  | "currency"
  | "traffic"
  | "invalid"
  | "below_min"
  | "above_max"
  | "days"
  | "no_places"
  | "no_ages"
  | "need_code"
  | "bad_code"
  | "code_expires"
  | "not_on_account"
  | "choose_identity"
  | "post_private"
  | "attempts"
  | "changed"
  | "unsure"
  | "still_on"
  | ApiErrorKind;

export interface ErrorInfo {
  min?: number;
  max?: number;
  currency?: string;
  /** A Baghdad day, YYYY-MM-DD. */
  date?: string;
  days?: number;
  /** TikTok's own words, for "other" (already cleaned of any token). */
  message?: string;
}

/** What the edit step starts from: the plan, with the budget in US dollars. */
export interface FormDefaults {
  /** US dollars a day, whatever the ad account is billed in. */
  daily: number;
  days: number;
  places: string[];
  ages: string[];
  objective: string;
  currency: "USD";
  /** Set for an ad account billed in dinar: dinars per dollar, for the form's hint (the browser has no server settings). */
  iqdPerUsd?: number;
}

/** What the owner may change before confirming. */
export interface Edits {
  daily?: number;
  days?: number;
  places?: string[];
  ages?: string[];
  objective?: string;
  adCode?: string;
  identityId?: string;
}

export type PrepareResult =
  | { ok: true; terms: TikTokCampaignTerms; hash: string; form: FormDefaults }
  | { ok: false; error: CreateError; info?: ErrorInfo; form?: FormDefaults; identities?: { id: string; name: string }[] };

export type CampaignStatus = "PENDING" | "CREATED" | "PARTIAL" | "FAILED";

/** A create attempt as the screens show it. */
export interface CampaignView {
  id: string;
  /** PENDING for more than five minutes is shown as PARTIAL ("check Ads Manager"). */
  status: CampaignStatus;
  advertiserId: string;
  campaignId: string | null;
  adgroupId: string | null;
  adId: string | null;
  currency: string;
  dailyMinor: number;
  days: number;
  totalMinor: number;
  /** The daily budget in US cents, when the attempt's saved terms have it (a dinar account's row is in dinar). */
  dailyUsdCents?: number;
  objective: string;
  startDay: string | null;
  endDay: string | null;
  createdAt: string;
  error: CreateError | null;
}

export type CreateResult =
  | { ok: true; row: CampaignView; replay: boolean; forcedOff?: boolean }
  | { ok: false; error: CreateError; info?: ErrorInfo; row?: CampaignView; fresh?: Extract<PrepareResult, { ok: true }>; replay?: boolean };

const PREPARE_TIMEOUT_MS = 8_000;
const CREATE_TIMEOUT_MS = 10_000;
const STUCK_MS = 5 * 60_000;

const apiFail = (r: { kind: ApiErrorKind; message: string }): PrepareResult => ({ ok: false, error: r.kind, ...(r.kind === "other" ? { info: { message: r.message.slice(0, 200) } } : {}) });

function formOf(brief: SavedTikTokBrief["brief"], edits: Edits): FormDefaults {
  const inCatalogue = (list: string[] | undefined, items: typeof LOCATIONS) =>
    list ? [...new Set(list.map((l) => itemOf(items, l)?.label).filter((l): l is string => !!l))] : undefined;
  return {
    // Only a daily the owner left out takes the plan's; a cleared or unreadable one (NaN) goes on to checkBudget and is refused.
    daily: edits.daily === undefined ? startDailyUsd(planDailyUsd(brief)) : edits.daily,
    days: typeof edits.days === "number" ? edits.days : brief.days,
    places: inCatalogue(edits.places, LOCATIONS) ?? brief.locations,
    ages: inCatalogue(edits.ages, AGE_BANDS) ?? brief.ageBands,
    objective: (edits.objective && itemOf(OBJECTIVES, edits.objective)?.label) || brief.objective,
    currency: "USD",
  };
}

/** The post's TikTok id (Spark `tiktok_item_id`): a pasted long link holds it; a Gituas post gets it from TikTok once it is public. */
async function itemIdOf(tenantId: string, source: SavedTikTokBrief["source"]): Promise<string | null> {
  if (source.kind === "link") {
    const p = parseTikTokPostUrl(source.ref);
    return p.ok ? p.videoId : null;
  }
  try {
    const s = await fetchTikTokPostStatus(tenantId, source.ref);
    return "publiclyAvailablePostId" in s && s.publiclyAvailablePostId && /^\d{5,30}$/.test(s.publiclyAvailablePostId) ? s.publiclyAvailablePostId : null;
  } catch {
    return null;
  }
}

interface AdvertiserInfo {
  currency: string;
  timezone: string;
  /** The account's time zone as an IANA name this runtime knows, or null. */
  zone: string | null;
  status: string;
  name: string;
}

async function advertiserInfo(cred: AdsCred, timeoutMs: number): Promise<ApiResult<AdvertiserInfo | null>> {
  const r = await ttGet<{ list?: Record<string, unknown>[] }>(
    cred.token,
    "advertiser/info/",
    { advertiser_ids: [cred.advertiserId], fields: ["currency", "timezone", "display_timezone", "status", "name"] },
    timeoutMs,
  );
  if (!r.ok) return r;
  const a = Array.isArray(r.data.list) ? r.data.list[0] : undefined;
  if (!a) return { ok: true, data: null };
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    ok: true,
    data: {
      currency: text(a.currency).trim().toUpperCase(),
      timezone: text(a.display_timezone) || text(a.timezone),
      zone: validZone(text(a.display_timezone)) ?? validZone(text(a.timezone)),
      status: text(a.status).trim(),
      name: text(a.name) || cred.name,
    },
  };
}

/**
 * The exact terms of the campaign for one saved plan and the owner's edits. Reads only: nothing is created at TikTok (a Spark ad
 * code, when one is given, is authorised for the ad account, which spends nothing).
 */
export async function prepareTikTokCampaign(i: { tenantId: string; briefKey: string; edits?: Edits; now?: number; timeoutMs?: number }): Promise<PrepareResult> {
  const edits = i.edits ?? {};
  const timeoutMs = i.timeoutMs ?? PREPARE_TIMEOUT_MS;
  if (!tiktokAdsCreateAllowed(i.tenantId)) return { ok: false, error: "gate" };
  const [cred, cache] = await Promise.all([loadAdsCred(i.tenantId), readBoostCache(i.tenantId)]);
  if (!cred) return { ok: false, error: "not_connected" };
  const saved = cache.tiktok?.[i.briefKey];
  if (!saved) return { ok: false, error: "no_plan" };
  const brief = saved.brief;
  const form = formOf(brief, edits);
  // A plan made outside Iraq names no place, and Gituas' create form has Iraqi ones only.
  if (brief.noBudget && !form.places.length) return { ok: false, error: "gate" };

  // Stopped before the account is read below: the form still tells the owner of a dinar account what TikTok will get.
  const early = async (error: "traffic" | "bad_code"): Promise<PrepareResult> => {
    const a = await advertiserInfo(cred, timeoutMs);
    return { ok: false, error, form: a.ok && a.data?.currency === "IQD" ? { ...form, iqdPerUsd: iqdPerUsd() } : form };
  };
  const objectiveItem = itemOf(OBJECTIVES, form.objective);
  const objective = objectiveItem?.apiId as CreateObjective | undefined;
  if (!objective || !(CREATE_OBJECTIVES as readonly string[]).includes(objective)) return early("traffic");

  const code = edits.adCode ? cleanCode(edits.adCode) : null;
  if (edits.adCode && !code) return early("bad_code");

  const [info, regions, interests, ids, itemId, tenant, organic] = await Promise.all([
    advertiserInfo(cred, timeoutMs),
    loadRegions(cred.token, cred.advertiserId, objective, timeoutMs),
    brief.interests.length ? loadInterests(cred.token, cred.advertiserId, timeoutMs) : Promise.resolve({ ok: true as const, data: [] }),
    code ? Promise.resolve(null) : loadIdentities(cred.token, cred.advertiserId, timeoutMs),
    code ? Promise.resolve(null) : itemIdOf(i.tenantId, saved.source),
    db.tenant.findUnique({ where: { id: i.tenantId }, select: { name: true } }),
    db.oAuthCredential.findFirst({ where: { tenantId: i.tenantId, provider: "TIKTOK" }, orderBy: { createdAt: "desc" }, select: { providerAccountName: true } }),
  ]);

  if (!info.ok) return apiFail(info);
  if (!info.data) return { ok: false, error: "account_inactive" };
  // Never assume: an answer without the currency or the status is refused (a bare number would be sent in an unknown currency).
  const currency = info.data.currency;
  if (!currency) return { ok: false, error: "currency", form };
  const withCur: FormDefaults = { ...form, ...(currency === "IQD" ? { iqdPerUsd: iqdPerUsd() } : {}) };
  if (info.data.status !== "STATUS_ENABLE") return { ok: false, error: "account_inactive", form: withCur };
  const budget = checkBudget({ currency, daily: form.daily, days: form.days });
  if (!budget.ok) return { ok: false, error: budget.error, info: { min: budget.min, max: budget.max, currency: budget.currency }, form: withCur };

  if (!regions.ok) return { ...apiFail(regions), form: withCur } as PrepareResult;
  const where = matchPlaces(regions.data, form.places);
  if (!where.places.length) return { ok: false, error: "no_places", form: withCur };
  const ages = form.ages.map((a) => itemOf(AGE_BANDS, a)).filter((a): a is NonNullable<typeof a> => !!a?.apiId);
  if (!ages.length) return { ok: false, error: "no_ages", form: withCur };
  const gender = itemOf(GENDERS, brief.gender) ?? GENDERS[0];
  if (!interests.ok) return { ...apiFail(interests), form: withCur } as PrepareResult;
  const likes = matchInterests(interests.data, brief.interests);

  const zone = info.data.zone ?? DEFAULT_ZONE;
  const sched = schedule(i.now ?? Date.now(), budget.days, zone);
  let identity: TikTokCampaignTerms["identity"];
  let post: TikTokCampaignTerms["post"];
  let item: string;
  let via: TikTokCampaignTerms["via"];
  if (code) {
    const c = await useCode(cred.token, cred.advertiserId, code, timeoutMs);
    if (!c.ok) return { ...apiFail(c.kind === "other" || c.kind === "targeting" ? { ...c, kind: "identity" } : c), form: withCur } as PrepareResult;
    if (!c.data) return { ok: false, error: "bad_code", form: withCur };
    const lastMs = Date.parse(`${sched.endUtc.replace(" ", "T")}Z`);
    if (c.data.authEnd !== null && c.data.authEnd < lastMs) {
      return { ok: false, error: "code_expires", info: { date: baghdadDay(c.data.authEnd), days: budget.days }, form: withCur };
    }
    identity = c.data.identity;
    post = { caption: c.data.caption, cover: c.data.cover };
    item = c.data.itemId;
    via = "code";
  } else {
    if (!itemId) return { ok: false, error: saved.source.kind === "post" ? "post_private" : "need_code", form: withCur };
    if (!ids || !ids.ok) return ids ? ({ ...apiFail(ids), form: withCur } as PrepareResult) : { ok: false, error: "need_code", form: withCur };
    const pick = pickIdentity(ids.data, { connectedName: organic?.providerAccountName ?? null, chosenId: edits.identityId ?? null });
    if (!pick.ok) {
      return pick.why === "none"
        ? { ok: false, error: "need_code", form: withCur }
        : { ok: false, error: "choose_identity", form: withCur, identities: ids.data.map((x: LinkedIdentity) => ({ id: x.id, name: x.name })) };
    }
    const p = await loadPostOf(cred.token, cred.advertiserId, pick.identity, itemId, timeoutMs);
    if (!p.ok && (p.kind === "token" || p.kind === "rate" || p.kind === "server" || p.kind === "permission")) return { ...apiFail(p), form: withCur } as PrepareResult;
    if (!p.ok || !p.data) return { ok: false, error: "not_on_account", form: withCur, identities: ids.data.map((x) => ({ id: x.id, name: x.name })) };
    identity = { type: pick.identity.type, id: pick.identity.id, ...(pick.identity.bcId ? { bcId: pick.identity.bcId } : {}), name: pick.identity.name };
    post = { caption: p.data.caption, cover: p.data.cover };
    item = p.data.itemId;
    via = "linked";
  }

  const terms: TikTokCampaignTerms = {
    advertiserId: cred.advertiserId,
    advertiserName: info.data.name || cred.name,
    currency,
    timezone: info.data.timezone,
    zone,
    briefKey: i.briefKey,
    objective,
    objectiveLabel: objectiveItem!.label,
    dailyMinor: budget.dailyMinor,
    days: budget.days,
    totalMinor: budget.totalMinor,
    dailyUsdCents: budget.dailyUsdCents,
    ...(budget.iqdPerUsd ? { iqdPerUsd: budget.iqdPerUsd } : {}),
    ...sched,
    places: where.places,
    droppedPlaces: where.dropped,
    ages: ages.map((a) => a.label),
    ageGroups: ages.map((a) => a.apiId!),
    gender: gender.label,
    genderApi: gender.apiId ?? "GENDER_UNLIMITED",
    interests: likes.interests,
    droppedInterests: likes.dropped,
    identity,
    itemId: item,
    via,
    post,
    shopName: tenant?.name ?? "",
    planDailyIqd: dailyIqd(brief),
  };
  return { ok: true, terms, hash: termsHash(terms), form: withCur };
}

// ---------------------------------------------------------------------------------------------------------------------

type Row = {
  id: string;
  status: string;
  advertiserId: string;
  tiktokCampaignId: string | null;
  tiktokAdgroupId: string | null;
  tiktokAdId: string | null;
  currency: string;
  dailyMinor: number;
  days: number;
  totalMinor: number;
  objective: string;
  snapshot: unknown;
  error: string | null;
  createdAt: Date;
};

const ERROR_KINDS: readonly string[] = ["token", "permission", "budget", "targeting", "identity", "rate", "server", "other", "unsure", "still_on"];

export function viewOf(r: Row, now = Date.now()): CampaignView {
  const snap = (r.snapshot ?? {}) as { terms?: Partial<TikTokCampaignTerms> };
  const stuck = r.status === "PENDING" && now - r.createdAt.getTime() > STUCK_MS;
  const kind = r.error ? r.error.split(":")[0].trim() : "";
  return {
    id: r.id,
    status: stuck ? "PARTIAL" : (r.status as CampaignStatus),
    advertiserId: r.advertiserId,
    campaignId: r.tiktokCampaignId,
    adgroupId: r.tiktokAdgroupId,
    adId: r.tiktokAdId,
    currency: r.currency,
    dailyMinor: r.dailyMinor,
    days: r.days,
    totalMinor: r.totalMinor,
    ...(typeof snap.terms?.dailyUsdCents === "number" ? { dailyUsdCents: snap.terms.dailyUsdCents } : {}),
    objective: r.objective,
    startDay: snap.terms?.startDay ?? null,
    endDay: snap.terms?.endDay ?? null,
    createdAt: r.createdAt.toISOString(),
    error: stuck ? "unsure" : ERROR_KINDS.includes(kind) ? (kind as CreateError) : r.error ? "other" : null,
  };
}

const SELECT = {
  id: true,
  status: true,
  advertiserId: true,
  tiktokCampaignId: true,
  tiktokAdgroupId: true,
  tiktokAdId: true,
  currency: true,
  dailyMinor: true,
  days: true,
  totalMinor: true,
  objective: true,
  snapshot: true,
  error: true,
  createdAt: true,
} as const;

/** The workspace's last create attempts, newest first (the "Campaigns Gituas made" list). */
export async function listTikTokCampaigns(tenantId: string, take = 10): Promise<CampaignView[]> {
  const rows = await db.tikTokAdCampaign.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take, select: SELECT });
  return rows.map((r) => viewOf(r));
}

function replayOf(r: Row): CreateResult {
  const v = viewOf(r);
  return v.status === "CREATED" ? { ok: true, row: v, replay: true } : { ok: false, error: v.error ?? (v.status === "FAILED" ? "server" : "unsure"), row: v, replay: true };
}

const failText = (kind: string, message: string) => `${kind}: ${message}`.slice(0, 500);

/** One create step; a call that may have reached TikTok is sent once more with the same request id (TikTok de-duplicates). */
async function step<T>(run: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const r = await run();
  return !r.ok && r.unsure ? run() : r;
}

const idOf = (data: unknown, key: string): string | null => {
  const d = (data ?? {}) as Record<string, unknown>;
  const v = d[key] ?? (Array.isArray(d[`${key}s`]) ? (d[`${key}s`] as unknown[])[0] : undefined);
  return typeof v === "string" || typeof v === "number" ? String(v) : null;
};

async function audit(tenantId: string, action: string, reasoning: string, metadata: Record<string, unknown>) {
  try {
    await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: metadata as object } });
  } catch (e) {
    console.error("[tiktok-create] audit failed:", e instanceof Error ? e.name : "unknown");
  }
}

type ReadBack = { forcedOff: boolean; stillOn: boolean; unverified: boolean };

/**
 * Every level must still be paused. Anything switched on (never expected) is switched off at the campaign at once: `forcedOff` when
 * TikTok took the switch-off, `stillOn` when it did not (the owner must pause it in Ads Manager). `unverified`: a read did not answer.
 */
async function readBack(cred: AdsCred, ids: { campaign: string; adgroup: string; ad: string }): Promise<ReadBack> {
  type Listed = { list?: { operation_status?: string }[] };
  const read = (path: string, filtering: Record<string, string[]>) => ttGet<Listed>(cred.token, path, { advertiser_id: cred.advertiserId, filtering }, CREATE_TIMEOUT_MS);
  const reads = await Promise.all([
    read("campaign/get/", { campaign_ids: [ids.campaign] }),
    read("adgroup/get/", { adgroup_ids: [ids.adgroup] }),
    read("ad/get/", { ad_ids: [ids.ad] }),
  ]);
  const lists = reads.map((r) => (r.ok && Array.isArray(r.data.list) && r.data.list.length ? r.data.list : null));
  const unverified = lists.some((l) => l === null);
  const on = lists.some((l) => (l ?? []).some((x) => x.operation_status === "ENABLE"));
  if (!on) return { forcedOff: false, stillOn: false, unverified };
  const off = await ttPost(cred.token, "campaign/status/update/", { advertiser_id: cred.advertiserId, campaign_ids: [ids.campaign], operation_status: "DISABLE" }, CREATE_TIMEOUT_MS);
  return off.ok ? { forcedOff: true, stillOn: false, unverified } : { forcedOff: false, stillOn: true, unverified };
}

/**
 * Create the campaign the owner confirmed. `idemKey` ("ui:<nonce>" / "chat:<hash>") makes a second call return the first attempt;
 * `expectHash` is the hash of the terms the owner saw: different terms now (something changed at TikTok, or the day turned) are
 * returned for a fresh confirmation instead of being created.
 */
export async function createTikTokCampaign(i: { tenantId: string; userId: string; idemKey: string; briefKey: string; edits?: Edits; expectHash: string; now?: number }): Promise<CreateResult> {
  if (!tiktokAdsCreateAllowed(i.tenantId)) return { ok: false, error: "gate" };
  const key = i.idemKey.slice(0, 200);
  const before = await db.tikTokAdCampaign.findUnique({ where: { tenantId_idemKey: { tenantId: i.tenantId, idemKey: key } }, select: SELECT });
  // A FAILED attempt left nothing at TikTok: the same key (the chat's same terms in the same thread) starts a fresh attempt instead of
  // replaying a passing failure (rate, server, a token since reconnected) for the rest of the day. The old row keeps counting.
  if (before && before.status === "FAILED") await db.tikTokAdCampaign.update({ where: { id: before.id }, data: { idemKey: `retired:${before.id}` } });
  else if (before) return replayOf(before);

  const since = new Date(`${baghdadDay(i.now ?? Date.now())}T00:00:00+03:00`);
  const today = await db.tikTokAdCampaign.count({ where: { tenantId: i.tenantId, createdAt: { gte: since } } });
  if (today >= ATTEMPTS_PER_DAY) return { ok: false, error: "attempts", info: { max: ATTEMPTS_PER_DAY } };

  const prep = await prepareTikTokCampaign({ tenantId: i.tenantId, briefKey: i.briefKey, edits: i.edits, now: i.now });
  if (!prep.ok) return { ok: false, error: prep.error, info: prep.info };
  if (prep.hash !== i.expectHash) return { ok: false, error: "changed", fresh: prep };
  const t = prep.terms;
  const cred = await loadAdsCred(i.tenantId);
  if (!cred || cred.advertiserId !== t.advertiserId) return { ok: false, error: "changed", fresh: prep };

  let row: Row | null;
  try {
    // The day's cap, atomically: a per-workspace lock serialises the count and the insert, so creates running at once (two tabs, the
    // page and the chat) cannot all pass the count above.
    row = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tiktok-create:${i.tenantId}`}))`;
      const n = await tx.tikTokAdCampaign.count({ where: { tenantId: i.tenantId, createdAt: { gte: since } } });
      if (n >= ATTEMPTS_PER_DAY) return null;
      return tx.tikTokAdCampaign.create({
        data: {
          tenantId: i.tenantId,
          idemKey: key,
          advertiserId: t.advertiserId,
          briefKey: t.briefKey.slice(0, 200),
          status: "PENDING",
          objective: t.objective,
          currency: t.currency,
          dailyMinor: t.dailyMinor,
          days: t.days,
          totalMinor: t.totalMinor,
          identityType: t.identity.type,
          itemId: t.itemId,
          snapshot: { terms: t, termsHash: prep.hash } as object,
          createdBy: i.userId,
        },
        select: SELECT,
      });
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      const first = await db.tikTokAdCampaign.findUnique({ where: { tenantId_idemKey: { tenantId: i.tenantId, idemKey: key } }, select: SELECT });
      if (first) return replayOf(first);
    }
    throw e;
  }
  if (!row) return { ok: false, error: "attempts", info: { max: ATTEMPTS_PER_DAY } };
  const rowId = row.id;

  const meta = { rowId, advertiserId: t.advertiserId, currency: t.currency, dailyMinor: t.dailyMinor, days: t.days, totalMinor: t.totalMinor, objective: t.objective, identityType: t.identity.type };
  const finish = async (status: CampaignStatus, data: { campaign?: string | null; adgroup?: string | null; ad?: string | null; error?: string | null }) => {
    const done = await db.tikTokAdCampaign.update({
      where: { id: rowId },
      data: { status, tiktokCampaignId: data.campaign ?? null, tiktokAdgroupId: data.adgroup ?? null, tiktokAdId: data.ad ?? null, error: data.error ?? null },
      select: SELECT,
    });
    return viewOf(done);
  };

  // a. Campaign.
  const c = await step(() => ttPost<unknown>(cred.token, "campaign/create/", campaignBody(t, reqId(rowId, "campaign")), CREATE_TIMEOUT_MS));
  if (!c.ok) {
    const status: CampaignStatus = c.unsure ? "PARTIAL" : "FAILED";
    const kind: CreateError = c.unsure ? "unsure" : c.kind;
    const v = await finish(status, { error: failText(kind, c.message) });
    await audit(i.tenantId, c.unsure ? "ads.tiktok_campaign_partial" : "ads.tiktok_campaign_failed", `TikTok campaign not created (${kind}).`, { ...meta, step: "campaign", code: c.code });
    return { ok: false, error: kind, info: kind === "other" ? { message: c.message.slice(0, 200) } : undefined, row: v };
  }
  const campaignId = idOf(c.data, "campaign_id");
  if (!campaignId) {
    const v = await finish("PARTIAL", { error: failText("unsure", "campaign/create returned no campaign_id") });
    await audit(i.tenantId, "ads.tiktok_campaign_partial", "TikTok answered without a campaign id.", { ...meta, step: "campaign" });
    return { ok: false, error: "unsure", row: v };
  }
  await db.tikTokAdCampaign.update({ where: { id: rowId }, data: { tiktokCampaignId: campaignId } });

  // A later step failed: delete the empty paused campaign (it takes its children with it). If even that fails it is PARTIAL: it
  // stays paused in Ads Manager and cannot spend.
  const cleanUp = async (stepName: string, r: { kind: ApiErrorKind; message: string; code: number; unsure?: boolean }, ids: { adgroup?: string | null }) => {
    const del = await ttPost(cred.token, "campaign/status/update/", { advertiser_id: t.advertiserId, campaign_ids: [campaignId], operation_status: "DELETE" }, CREATE_TIMEOUT_MS);
    // Deleting the campaign takes whatever an unsure step may have made with it, so the delete alone decides FAILED or PARTIAL.
    const kind: CreateError = r.unsure ? "unsure" : r.kind;
    const deleted = del.ok;
    const v = await finish(deleted ? "FAILED" : "PARTIAL", { campaign: campaignId, adgroup: ids.adgroup ?? null, error: failText(kind, r.message) });
    await audit(i.tenantId, deleted ? "ads.tiktok_campaign_failed" : "ads.tiktok_campaign_partial", deleted ? `TikTok ${stepName} failed (${kind}); the empty campaign was deleted.` : `TikTok ${stepName} failed (${kind}); a paused campaign is left in Ads Manager.`, {
      ...meta,
      step: stepName,
      code: r.code,
      campaignId,
      cleanedUp: deleted,
    });
    return { ok: false as const, error: kind, info: kind === "other" ? { message: r.message.slice(0, 200) } : undefined, row: v };
  };

  // b. Ad group.
  const g = await step(() => ttPost<unknown>(cred.token, "adgroup/create/", adgroupBody(t, campaignId, reqId(rowId, "adgroup")), CREATE_TIMEOUT_MS));
  if (!g.ok) return cleanUp("adgroup", g, {});
  const adgroupId = idOf(g.data, "adgroup_id");
  if (!adgroupId) return cleanUp("adgroup", { kind: "server", code: 0, message: "adgroup/create returned no adgroup_id", unsure: true }, {});
  await db.tikTokAdCampaign.update({ where: { id: rowId }, data: { tiktokAdgroupId: adgroupId } });

  // c. Ad (no request_id in ad/create's spec: it is sent once).
  const a = await ttPost<unknown>(cred.token, "ad/create/", adBody(t, adgroupId), CREATE_TIMEOUT_MS);
  if (!a.ok) return cleanUp("ad", a, { adgroup: adgroupId });
  const adId = idOf(a.data, "ad_id");
  if (!adId) return cleanUp("ad", { kind: "server", code: 0, message: "ad/create returned no ad_id", unsure: true }, { adgroup: adgroupId });

  // d. Read back: everything must be paused.
  let back: ReadBack = { forcedOff: false, stillOn: false, unverified: true };
  try {
    back = await readBack(cred, { campaign: campaignId, adgroup: adgroupId, ad: adId });
  } catch {
    /* the reads are a safety net; everything was created DISABLE. Recorded as unverified. */
  }
  const ids = { campaign: campaignId, adgroup: adgroupId, ad: adId };
  if (back.stillOn) {
    const v = await finish("PARTIAL", { ...ids, error: failText("still_on", "a level read back as switched on and the switch-off failed") });
    await audit(i.tenantId, "ads.tiktok_campaign_still_on", "A level read back as switched on and switching it off failed; the owner must pause it in Ads Manager.", { ...meta, campaignId, adgroupId, adId, readBack: back.unverified ? "unverified" : "checked" });
    return { ok: false, error: "still_on", row: v };
  }
  const v = await finish("CREATED", ids);
  await audit(i.tenantId, "ads.tiktok_campaign_created", `Created a paused TikTok campaign (${t.objective}, ${t.days} days).`, { ...meta, campaignId, adgroupId, adId, readBack: back.unverified ? "unverified" : "checked" });
  if (back.forcedOff) await audit(i.tenantId, "ads.tiktok_campaign_forced_off", "A level read back as switched on; the campaign was switched off at once.", { ...meta, campaignId });
  return { ok: true, row: v, replay: false, ...(back.forcedOff ? { forcedOff: true } : {}) };
}
