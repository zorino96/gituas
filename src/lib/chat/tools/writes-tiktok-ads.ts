// create_tiktok_campaign: TikTok Ads stage 2 in the chat. From a saved TikTok boost plan, Gituas creates the campaign, ad group and ad
// at TikTok, ALL PAUSED: nothing can spend until the owner switches it on in TikTok Ads Manager. The card shows the exact numbers (ad
// account and currency, budget a day, days, the most it can spend, dates, audience, post) and pins the hash of those terms; it
// creates exactly that or nothing. OWNER only, behind the TIKTOK_ADS_CREATE gate.
//
// Risk "standing": it runs at once (everything but a delete does) and is created PAUSED; push notifications show no button for it. Not
// "money", which autonomy ALL would run without a card. There is deliberately no tool that switches a campaign on, changes or deletes
// one: the chat can never make a campaign spend.

import { createHash } from "node:crypto";
import { z } from "zod";

import { parseTikTokPostUrl } from "@/lib/ads/tiktok-brief";
import { adsManagerUrl, tiktokAdsCreateAllowed } from "@/lib/ads/tiktok-config";
import { createTikTokCampaign, prepareTikTokCampaign, type Edits } from "@/lib/ads/tiktok-create";
import { createErrorText, resultText, termsLines } from "@/lib/ads/tiktok-create-view";
import { readBoostCache } from "@/lib/boost/cache";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { soonSentence } from "@/lib/platform/coming-soon";
import { defineWrite, type Card, type ToolCtx, type WriteResult, type WriteTool } from "../types";
import { refuse } from "./writes-common";

const GOALS = ["Reach", "Video views", "Community interaction"] as const;

const schema = z
  .object({
    plan: z.string().trim().min(1).max(300).optional().describe("Which saved plan: the publish id or TikTok link given to get_tiktok_boost_brief, or its plan_key. Left out: the latest saved plan."),
    daily: z.number().positive().max(100_000).describe("Budget a day in US dollars, as the owner said it, also when the ad account is billed in Iraqi dinar (Gituas converts it for TikTok): never pass a dinar amount. Never choose it yourself."),
    days: z.number().int().min(1).max(30).describe("How many days it runs, as the owner said it."),
    places: z.array(z.string().trim().min(1).max(40)).min(1).max(12).optional().describe("Places from the plan's list (Iraq, Erbil, Sulaymaniyah, Duhok, Halabja, Kirkuk, Baghdad, Basra, Mosul, Najaf, Karbala) when the owner changes them"),
    ages: z.array(z.string().trim().min(1).max(12)).min(1).max(5).optional().describe('Age bands ("18-24", "25-34", "35-44", "45-54", "55+") when the owner changes them'),
    goal: z.enum(GOALS).optional().describe("Only when the plan's goal is Traffic (not created here) or the owner asks for another goal"),
    ad_code: z.string().trim().min(8).max(300).optional().describe("A Spark ad code the owner pasted from the TikTok app, when their TikTok account is not linked to the ad account"),
    account: z.string().trim().min(1).max(80).optional().describe("The id of the linked TikTok account that owns the post, when the card asked to choose one"),
    terms_hash: z.string().regex(/^[0-9a-f]{64}$/).optional().describe("Set by the card; never set it yourself"),
  })
  .strict();
type Args = z.output<typeof schema>;

/** The saved plan's key ("TT:<post id or link>"), from what the model passed or the latest plan. Null when there is none. */
async function planKey(tenantId: string, plan: string | undefined): Promise<string | null> {
  const saved = (await readBoostCache(tenantId)).tiktok ?? {};
  if (!plan) {
    const latest = Object.entries(saved).sort((a, b) => b[1].at.localeCompare(a[1].at))[0];
    return latest ? latest[0] : null;
  }
  const p = plan.trim();
  const tries = [p, `TT:${p}`];
  const link = parseTikTokPostUrl(p);
  if (link.ok) tries.push(`TT:${link.videoId ?? link.url}`);
  return tries.find((k) => k.startsWith("TT:") && saved[k]) ?? null;
}

const editsOf = (a: Args): Edits => ({
  daily: a.daily,
  days: a.days,
  ...(a.places ? { places: a.places } : {}),
  ...(a.ages ? { ages: a.ages } : {}),
  ...(a.goal ? { objective: a.goal } : {}),
  ...(a.ad_code ? { adCode: a.ad_code } : {}),
  ...(a.account ? { identityId: a.account } : {}),
});

/** The same arguments in a fixed order: confirming the same terms twice in one thread finds the first campaign (a FAILED one is retried). */
function idemKey(ctx: ToolCtx, a: Args): string {
  const canonical = JSON.stringify(Object.keys(a).sort().map((k) => [k, (a as Record<string, unknown>)[k]]));
  return `chat:${createHash("sha256").update(`${ctx.threadId}\n${canonical}`).digest("hex")}`;
}

const GATE = (): string => `${soonSentence("tiktok_ads_create", "en")} Tell the owner in their language; the plan from get_tiktok_boost_brief is what works now.`;
const OWNER_ONLY = "Only the workspace owner can create TikTok campaigns (once switched on they spend the owner's money). Tell the person the owner does it.";
const NO_PLAN = "There is no saved TikTok plan for that post. Call get_tiktok_boost_brief first (with the post or link), then try again with the owner's budget and days.";

function guard(ctx: ToolCtx): void {
  if (!tiktokAdsCreateAllowed(ctx.tenantId)) refuse(GATE());
  if (ctx.role !== "OWNER") refuse(OWNER_ONLY);
}

const create_tiktok_campaign = defineWrite({
  name: "create_tiktok_campaign",
  description:
    "Creates the TikTok campaign of a saved boost plan (get_tiktok_boost_brief) at TikTok, PAUSED: campaign, ad group and a Spark Ad of the owner's own post, all switched off, so nothing can spend until the owner switches it on in TikTok Ads Manager (this chat cannot switch it on). " +
    "Only when get_tiktok_boost_brief's result has create_in_app and the owner asks to create it. Ask the owner for the daily budget in US dollars and the number of days; never choose them yourself. " +
    "It is created at once (paused), and the answer names the exact money, dates, audience and post: say them back. If the answer says the post is not on a linked TikTok account, the owner either links it in Ads Manager or pastes a Spark ad code (ad_code).",
  schema,
  kinds: ["shop"],
  permission: "team",
  risk: "standing",
  long: true,
  label: (lang) => tiktokAdsWords(lang).create.chatWorking,
  async card(ctx, args): Promise<Card> {
    guard(ctx);
    const key = await planKey(ctx.tenantId, args.plan);
    if (!key) return refuse(NO_PLAN);
    const p = await prepareTikTokCampaign({ tenantId: ctx.tenantId, briefKey: key, edits: editsOf(args), timeoutMs: 4_000 });
    if (!p.ok) {
      const extra =
        p.error === "choose_identity" || p.error === "not_on_account"
          ? ` Linked TikTok accounts: ${(p.identities ?? []).map((x) => `${x.name} (account: ${x.id})`).join(", ") || "none"}. Ask the owner which one owns the post (pass account), or for a Spark ad code (ad_code).`
          : p.error === "need_code" || p.error === "post_private" || p.error === "bad_code" || p.error === "code_expires"
            ? " Ask the owner for a Spark ad code from the TikTok app (ad_code), or to link the TikTok account in Ads Manager."
            : p.error === "traffic"
              ? " Ask the owner to choose Video views, Reach or Community interaction (goal)."
              : "";
      return refuse(`${createErrorText("en", p.error, p.info)}${extra}`);
    }
    const c = tiktokAdsWords(ctx.lang).create;
    return {
      title: c.cardTitle,
      lines: [...termsLines(p.terms, ctx.lang).map((l) => ({ label: l.label, value: l.value })), { label: c.confirmTitle, value: c.pausedNote }],
      pin: { plan: key, terms_hash: p.hash },
    };
  },
  async execute(ctx, args): Promise<WriteResult> {
    guard(ctx);
    const c = tiktokAdsWords(ctx.lang).create;
    if (!args.terms_hash || !args.plan?.startsWith("TT:")) return { ok: false, text: c.errors.changed };
    const r = await createTikTokCampaign({ tenantId: ctx.tenantId, userId: ctx.userId, idemKey: idemKey(ctx, args), briefKey: args.plan, edits: editsOf(args), expectHash: args.terms_hash });
    if (r.ok) {
      const text = [resultText(ctx.lang, r.row), r.forcedOff ? c.forcedOff : ""].filter(Boolean).join(" ");
      return {
        ok: true,
        text,
        data: { status: "created_paused", campaign_id: r.row.campaignId, adgroup_id: r.row.adgroupId, ad_id: r.row.adId, ads_manager: adsManagerUrl(r.row.advertiserId), note: "Everything is paused. Only the owner switches it on, in TikTok Ads Manager." },
      };
    }
    if (r.error === "changed") return { ok: false, text: c.errors.changed, data: { note: "The terms changed since the card. Propose the tool again so the owner sees the new card." } };
    return { ok: false, text: r.row ? resultText(ctx.lang, r.row, r.error, r.info) : createErrorText(ctx.lang, r.error, r.info), ...(r.row ? { data: { status: r.row.status.toLowerCase(), campaign_id: r.row.campaignId, ads_manager: adsManagerUrl(r.row.advertiserId) } } : {}) };
  },
});

export const TIKTOK_ADS_WRITE_TOOLS: WriteTool[] = [create_tiktok_campaign];
