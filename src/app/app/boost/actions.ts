"use server";

import { randomUUID } from "node:crypto";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { currentActor } from "@/lib/mcp/actor";
import { dict, getLang } from "@/lib/i18n";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { can } from "@/lib/newsroom/roles";
import { withAccounts } from "@/lib/oauth/account-scope";
import { analyzePost } from "@/lib/boost/analyze";
import { runTikTokBrief } from "@/lib/ads/tiktok-boost";
import { tiktokAdsCreateAllowed } from "@/lib/ads/tiktok-config";
import { createTikTokCampaign, prepareTikTokCampaign, type CampaignView, type CreateError, type Edits, type FormDefaults } from "@/lib/ads/tiktok-create";
import { createErrorText, resultText } from "@/lib/ads/tiktok-create-view";
import type { TikTokCampaignTerms } from "@/lib/ads/tiktok-terms";
import { dailyAllowance, postKey, readBoostCache, REANALYSE_MS, withAnalysis, writeBoostCache, type SavedAnalysis, type SavedTikTokBrief } from "@/lib/boost/cache";
import { accountChoiceFrom, currentWorkspace } from "../data";

/**
 * Analyse one of the shop's own published posts for boosting. A post analysed in the last few
 * hours comes back from the saved copy (free); otherwise it counts against the day's allowance.
 * `fb` / `ig` are the account the page is showing (the account switcher), checked server-side.
 */
export async function analyzePostAction(input: { platform: "FB" | "IG"; postId: string; fb?: string; ig?: string; force?: boolean }): Promise<
  { ok: true; key: string; analysis: SavedAnalysis; left: number; cached: boolean } | { ok: false; error: string }
> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  const b = t.boost;
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (ws.kind !== "MERCHANT") return { ok: false, error: b.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false, error: t.nr.team.roles.notAllowed };
  const platform = input?.platform === "IG" ? "IG" : input?.platform === "FB" ? "FB" : null;
  const postId = String(input?.postId ?? "");
  if (!platform || !/^[\d_]{3,60}$/.test(postId)) return { ok: false, error: b.notFound };

  const key = postKey(platform, postId);
  const [cache, allowance] = await Promise.all([readBoostCache(ws.id), dailyAllowance(ws.id)]);
  const saved = cache.posts[key];
  if (saved && !input.force && Date.now() - new Date(saved.at).getTime() < REANALYSE_MS) {
    return { ok: true, key, analysis: saved, left: Math.max(0, allowance - cache.used), cached: true };
  }
  if (cache.used >= allowance) return { ok: false, error: b.limit };

  const { choice } = await accountChoiceFrom(ws.id, { fb: input.fb, ig: input.ig });
  const r = await withAccounts(choice, () => analyzePost(ws.id, platform, postId));
  if (!r.ok) return { ok: false, error: r.error === "not_found" ? b.notFound : b.failed };
  // Read again just before writing: another analysis may have finished meanwhile.
  const next = withAnalysis(await readBoostCache(ws.id), key, r.analysis);
  await writeBoostCache(ws.id, next);
  return { ok: true, key, analysis: r.analysis, left: Math.max(0, allowance - next.used), cached: false };
}

/**
 * Put the connected Instagram account in another business (store) of this workspace: the one whose
 * Page is chosen. Accounts join a store when they are connected, and with several Pages the first
 * guess can be the wrong business. The account's history stays where it was.
 */
export async function moveInstagramAction(input: { storeId: string; igUserId: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  const b = t.boost;
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (ws.kind !== "MERCHANT") return { ok: false, error: b.shopOnly };
  if (!can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed };
  const igUserId = String(input?.igUserId ?? "");
  const [target, cred] = await Promise.all([
    db.store.findFirst({ where: { id: String(input?.storeId ?? ""), tenantId: ws.id }, select: { id: true, igUserId: true } }),
    db.oAuthCredential.findFirst({ where: { tenantId: ws.id, provider: "META_INSTAGRAM", providerAccountId: igUserId }, select: { providerAccountName: true } }),
  ]);
  if (!target || !cred) return { ok: false, error: b.moveFailed };
  if (target.igUserId === igUserId) return { ok: true };
  if (target.igUserId) return { ok: false, error: b.moveTaken };
  await db.$transaction([
    db.store.updateMany({ where: { tenantId: ws.id, igUserId }, data: { igUserId: null } }),
    db.store.update({ where: { id: target.id }, data: { igUserId, igUsername: (cred.providerAccountName ?? "").replace(/^@/, "") || null } }),
  ]);
  await db.auditLog.create({
    data: { tenantId: ws.id, actor: "USER", action: "store.instagram_moved", reasoning: `Moved Instagram ${cred.providerAccountName ?? igUserId} to another business.`, metadata: { igUserId, storeId: target.id } },
  });
  return { ok: true };
}

/**
 * A TikTok boost plan for one post: one the shop published through Gituas (`post` = its publish id) or a pasted link. Nothing is
 * created at TikTok: the person enters the plan in TikTok Ads Manager. A new plan counts against the day's allowance (shared with
 * the post analyses above); one made in the last hours for the same post comes back free.
 */
export async function tiktokBriefAction(input: { post?: string; link?: string; about?: string; force?: boolean }): Promise<
  { ok: true; key: string; saved: SavedTikTokBrief; left: number; cached: boolean } | { ok: false; error: string }
> {
  const lang = await getLang();
  const [ws, t] = await Promise.all([currentWorkspace(), Promise.resolve(dict(lang))]);
  const e = tiktokAdsWords(lang).boost.errors;
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (ws.kind !== "MERCHANT") return { ok: false, error: e.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false, error: e.forbidden };
  const r = await runTikTokBrief({
    tenantId: ws.id,
    lang,
    post: typeof input?.post === "string" && input.post ? input.post : undefined,
    link: typeof input?.link === "string" && input.link.trim() ? input.link : undefined,
    about: typeof input?.about === "string" ? input.about : undefined,
    force: input?.force === true,
  });
  return r.ok ? r : { ok: false, error: e[r.error] };
}

// ---------------------------------------------------------------------------------------------------------------------
// TikTok Ads stage 2: create the campaign at TikTok, PAUSED. OWNER only (once switched on in Ads Manager the ads spend the owner's
// money), behind the TIKTOK_ADS_CREATE gate. There is no action that switches a campaign on: that happens in TikTok Ads Manager.

export interface TikTokEditsInput {
  daily?: unknown;
  days?: unknown;
  places?: unknown;
  ages?: unknown;
  objective?: unknown;
  adCode?: unknown;
  identityId?: unknown;
}

const labelList = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 40)).filter(Boolean).slice(0, 12) : undefined;

/** Only the fields the edit step has, each checked for type and size; the rules themselves are applied by prepareTikTokCampaign. */
function cleanEdits(e: TikTokEditsInput | undefined): Edits {
  const out: Edits = {};
  if (!e || typeof e !== "object") return out;
  const daily = typeof e.daily === "number" ? e.daily : typeof e.daily === "string" && e.daily.trim() ? Number(e.daily) : undefined;
  if (daily !== undefined) out.daily = daily;
  const days = typeof e.days === "number" ? e.days : typeof e.days === "string" && e.days.trim() ? Number(e.days) : undefined;
  if (days !== undefined) out.days = days;
  const places = labelList(e.places);
  if (places) out.places = places;
  const ages = labelList(e.ages);
  if (ages) out.ages = ages;
  if (typeof e.objective === "string" && e.objective.trim()) out.objective = e.objective.trim().slice(0, 40);
  if (typeof e.adCode === "string" && e.adCode.trim()) out.adCode = e.adCode.trim().slice(0, 300);
  if (typeof e.identityId === "string" && /^[\w-]{1,80}$/.test(e.identityId)) out.identityId = e.identityId;
  return out;
}

const briefKeyOf = (v: unknown): string | null => (typeof v === "string" && v.startsWith("TT:") && v.length <= 200 ? v : null);

type Prepared = { terms: TikTokCampaignTerms; hash: string; nonce: string; form: FormDefaults };
type Failed = { ok: false; error: string; code: CreateError | "forbidden" | "signIn" | "shopOnly"; form?: FormDefaults; identities?: { id: string; name: string }[] };

async function ownerWorkspace(): Promise<{ ok: true; tenantId: string; userId: string; lang: Awaited<ReturnType<typeof getLang>> } | Failed> {
  const lang = await getLang();
  const [ws, t] = await Promise.all([currentWorkspace(), Promise.resolve(dict(lang))]);
  const e = tiktokAdsWords(lang).create.errors;
  if (!ws) return { ok: false, error: t.actions.common.signIn, code: "signIn" };
  if (ws.kind !== "MERCHANT") return { ok: false, error: e.shopOnly, code: "shopOnly" };
  if (!can(ws.role, "team")) return { ok: false, error: e.forbidden, code: "forbidden" };
  if (!tiktokAdsCreateAllowed(ws.id)) return { ok: false, error: e.gate, code: "gate" };
  const userId = currentActor()?.userId ?? (await auth())?.user?.id;
  if (!userId) return { ok: false, error: t.actions.common.signIn, code: "signIn" };
  return { ok: true, tenantId: ws.id, userId, lang };
}

/** The exact terms for the confirm screen (reads only; nothing is created). `nonce` goes back with Create: it is the idempotency key. */
export async function prepareTikTokCampaignAction(input: { briefKey: string; edits?: TikTokEditsInput }): Promise<({ ok: true } & Prepared) | Failed> {
  const o = await ownerWorkspace();
  if (!o.ok) return o;
  const briefKey = briefKeyOf(input?.briefKey);
  if (!briefKey) return { ok: false, error: createErrorText(o.lang, "no_plan"), code: "no_plan" };
  const r = await prepareTikTokCampaign({ tenantId: o.tenantId, briefKey, edits: cleanEdits(input?.edits) });
  if (!r.ok) return { ok: false, error: createErrorText(o.lang, r.error, r.info), code: r.error, form: r.form, identities: r.identities };
  return { ok: true, terms: r.terms, hash: r.hash, nonce: randomUUID(), form: r.form };
}

/**
 * Create the campaign the owner confirmed, PAUSED. The same nonce twice returns the first attempt (a double click creates one
 * campaign). Terms that differ from the confirmed hash come back as `fresh` for a new confirmation instead of being created.
 */
export async function createTikTokCampaignAction(input: { briefKey: string; edits?: TikTokEditsInput; nonce: string; hash: string }): Promise<
  | { ok: true; row: CampaignView; text: string; forcedOff: boolean }
  | (Failed & { row?: CampaignView; fresh?: Prepared })
> {
  const o = await ownerWorkspace();
  if (!o.ok) return o;
  const briefKey = briefKeyOf(input?.briefKey);
  const nonce = typeof input?.nonce === "string" && /^[0-9a-f-]{36}$/i.test(input.nonce) ? input.nonce : null;
  const hash = typeof input?.hash === "string" && /^[0-9a-f]{64}$/.test(input.hash) ? input.hash : null;
  if (!briefKey || !nonce || !hash) return { ok: false, error: createErrorText(o.lang, "changed"), code: "changed" };
  const r = await createTikTokCampaign({ tenantId: o.tenantId, userId: o.userId, idemKey: `ui:${nonce}`, briefKey, edits: cleanEdits(input?.edits), expectHash: hash });
  if (r.ok) {
    const c = tiktokAdsWords(o.lang).create;
    return { ok: true, row: r.row, text: r.forcedOff ? `${resultText(o.lang, r.row)} ${c.forcedOff}` : resultText(o.lang, r.row), forcedOff: !!r.forcedOff };
  }
  if (r.fresh) {
    return { ok: false, error: createErrorText(o.lang, "changed"), code: "changed", fresh: { terms: r.fresh.terms, hash: r.fresh.hash, nonce: randomUUID(), form: r.fresh.form } };
  }
  return { ok: false, error: r.row ? resultText(o.lang, r.row, r.error, r.info) : createErrorText(o.lang, r.error, r.info), code: r.error, row: r.row };
}
