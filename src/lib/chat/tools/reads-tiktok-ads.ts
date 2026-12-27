// get_tiktok_boost_brief: the TikTok boost brief for one post (stage 1). READ-ONLY for the person's accounts: it creates nothing
// at TikTok, spends no ad money and changes no setting. The AI writes the plan (goal, places, ages, gender, interests, a daily
// budget and days, an ad text, hashtags) from TikTok's own catalogue; the person enters it in TikTok Ads Manager. A new brief
// counts against the same daily allowance as a post analysis on the Boost page, and a saved one comes back free.
// Without arguments it lists the TikTok posts Gituas published and the briefs already saved. MCP exposes it through reads.ts.
// Stage 2: where the workspace may create campaigns (TIKTOK_ADS_CREATE gate) the result says so (plan_key, create_in_app); the creating
// itself is create_tiktok_campaign (writes-tiktok-ads.ts) or the Boost page, never this tool.

import { z } from "zod";

import { planDailyUsd, planReasons } from "@/lib/ads/tiktok-brief";
import { planPlaces } from "@/lib/ads/tiktok-catalogue";
import { briefRows } from "@/lib/ads/tiktok-view";
import { TIKTOK_ADS_MANAGER_URL, tiktokAdsCreateAllowed } from "@/lib/ads/tiktok-config";
import { loadTikTokBoost, runTikTokBrief, type BriefError } from "@/lib/ads/tiktok-boost";
import { boostUncapped } from "@/lib/boost/caps";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { isSoon, soonEntry } from "@/lib/platform/coming-soon";
import { defineRead, ToolRefusal, type ViewBlock } from "../types";

/** For the model, in English: why no brief was made. */
export const REFUSAL: Record<BriefError, string> = {
  need_input: "Say which TikTok post: call this tool without arguments to list the posts Gituas published, or pass the link of a TikTok post.",
  empty: "The link was empty. Ask the person for the link of the TikTok post.",
  invalid: "That is not a TikTok post link. Ask the person to copy the link from TikTok's Share button.",
  not_found: "That is not one of the TikTok posts Gituas published. List them by calling this tool without arguments, or use a link.",
  limit: "Today's allowance of analyses is used up (it is shared with the Boost page's post analyses). Tell the person to try tomorrow or upgrade the plan; do not retry.",
  ai: "The AI could not write the plan right now. Tell the person to try again in a moment.",
};

const appOrigin = () => process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "https://gituas.com";

export const get_tiktok_boost_brief = defineRead({
  name: "get_tiktok_boost_brief",
  description:
    "Writes a boost plan for ONE TikTok post that the person enters in TikTok Ads Manager: goal (Reach, Traffic, Video views or Community interaction), places, ages, gender and interests from TikTok's own lists, a daily budget in US dollars with the number of days, a short ad text in the person's language and hashtags; it creates nothing at TikTok and spends no ad money (creating the campaign: when the result has create_in_app, the owner can have it created PAUSED with create_tiktok_campaign or on the Boost page; otherwise it is coming soon: say so when asked). Pass `post` (a publish id from the list this tool returns when called with no arguments) or `link` (a TikTok post link the person gave), and optionally `about` (what the video is about, in the person's own words); with neither it lists the TikTok posts Gituas published and the plans already saved. A new plan uses one of the day's analyses (shared with the Boost page) and a plan made in the last hours for the same post comes back free unless `refresh` is true. Use it when the person asks to boost, promote or advertise a TikTok post.",
  schema: z
    .object({
      post: z.string().trim().min(1).max(120).optional(),
      link: z.string().trim().min(1).max(300).optional(),
      about: z.string().trim().max(500).optional(),
      refresh: z.boolean().optional(),
    })
    .strict(),
  kinds: ["shop"] as const,
  permission: "engage",
  risk: "read",
  label: (lang) => tiktokAdsWords(lang).chat.working,
  async run(ctx, args) {
    const w = tiktokAdsWords(ctx.lang);
    // Stage 2 gate for this workspace: the campaign can be created (paused) from Gituas.
    const create = tiktokAdsCreateAllowed(ctx.tenantId);
    const open = { label: w.boost.openAds, href: TIKTOK_ADS_MANAGER_URL };

    if (!args.post && !args.link) {
      const s = await loadTikTokBoost(ctx.tenantId);
      const view: ViewBlock[] = s.posts.length
        ? [{ kind: "list", title: w.chat.listTitle, items: s.posts.map((p) => ({ title: p.account ?? "TikTok", sub: w.boost.published(p.at.slice(0, 10)), href: p.url ?? undefined })) }]
        : [{ kind: "note", text: w.chat.noPosts, tone: "info" }];
      return {
        data: {
          posts: s.posts.map((p) => ({ id: p.id, published: p.at, account: p.account })),
          saved_plans: Object.keys(s.saved).length,
          // Only the Free plan has a daily number of analyses; a paid shop is limited by its AI allowance alone.
          analyses_left_today: boostUncapped(s.left) ? undefined : s.left,
          note: "TikTok returns an id, not a link, for a post made through Gituas: ask the person what the video is about (the `about` argument). Nothing is created at TikTok.",
        },
        view,
      };
    }

    const r = await runTikTokBrief({ tenantId: ctx.tenantId, lang: ctx.lang, post: args.post, link: args.link, about: args.about, force: args.refresh });
    if (!r.ok) throw new ToolRefusal(REFUSAL[r.error]);
    const b = r.saved.brief;
    const reasons = planReasons(b);
    const usd = planDailyUsd(b);
    // A plan for a shop outside Iraq names no place and no budget, and Gituas' create form has Iraqi places only.
    const pick = b.noBudget ? tiktokAdsWords("en").boost.pickPlaces : undefined;
    const view: ViewBlock[] = [
      { kind: "stats", title: w.boost.resultTitle, items: briefRows(b, ctx.lang), cta: open },
      ...(reasons.length ? [{ kind: "list" as const, title: w.boost.why, items: reasons.map((x) => ({ title: x })) }] : []),
      ...(r.saved.dropped.length ? [{ kind: "note" as const, text: `${w.boost.dropped} ${r.saved.dropped.join(", ")}`, tone: "info" as const }] : []),
      { kind: "note", text: r.cached ? `${w.chat.cachedNote} ${w.boost.nextSteps}` : w.boost.nextSteps, tone: "info" },
    ];
    return {
      data: {
        saved_plan: r.cached,
        analyses_left_today: boostUncapped(r.left) ? undefined : r.left,
        goal: b.objective,
        places: pick ? undefined : planPlaces(b.locations),
        ages: b.ageBands,
        gender: b.gender,
        interests: b.interests,
        ...(usd ? { daily_budget_usd: usd, total_usd: usd * b.days } : {}),
        daily_budget_iqd: b.dailyMinor,
        days: b.days,
        total_iqd: b.totalMinor,
        ad_text: b.adText,
        hashtags: b.hashtags,
        reasons,
        removed_not_in_tiktok: r.saved.dropped,
        coming_soon: isSoon("tiktok_ads_create", process.env, { tiktokAdsCreateAllowed: create }) ? soonEntry("tiktok_ads_create", ctx.lang) : undefined,
        ...(create && !pick ? { plan_key: r.key, create_in_app: `${appOrigin()}/app/boost` } : {}),
        pick_places: pick,
        next: pick
          ? `The person enters this plan in TikTok Ads Manager with their own budget. ${pick}`
          : create
          ? "Gituas created nothing at TikTok yet and no ad money was spent. The owner can now have it created PAUSED: in this chat with create_tiktok_campaign (ask the owner for the daily budget in US dollars and the number of days first; then create it at once), or on the Boost page. It is switched on only by the owner in TikTok Ads Manager."
          : "The person copies this plan into TikTok Ads Manager (the button is on the screen). Gituas created nothing at TikTok and no ad money was spent; TikTok enforces its own minimum budget.",
      },
      view,
    };
  },
});
