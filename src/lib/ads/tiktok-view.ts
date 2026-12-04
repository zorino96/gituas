// A TikTok boost brief as the person reads it: labelled rows in their language, shared by the boost screen and the chat.
// Catalogue values show in their language with TikTok's own English label after them (that is what Ads Manager lists).

import type { Lang } from "@/lib/i18n/lang";
import { shownName, tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { formatMoney } from "@/lib/shop/money";
import type { TikTokBrief } from "./tiktok-brief";

export function briefRows(b: TikTokBrief, lang: Lang): { label: string; value: string }[] {
  const w = tiktokAdsWords(lang).boost;
  const n = tiktokAdsWords(lang).names;
  const sep = lang === "en" ? ", " : "، ";
  return [
    { label: w.goal, value: shownName(n.objective, b.objective, lang) },
    { label: w.places, value: b.locations.map((l) => shownName(n.location, l, lang)).join(sep) },
    { label: w.ages, value: b.ageBands.join(sep) },
    { label: w.gender, value: shownName(n.gender, b.gender, lang) },
    { label: w.interests, value: b.interests.length ? b.interests.join(sep) : w.noInterests },
    { label: w.budget, value: w.budgetLine(formatMoney(b.dailyMinor, b.currency, lang), b.days, formatMoney(b.totalMinor, b.currency, lang)) },
    { label: w.adText, value: b.adText },
    ...(b.hashtags.length ? [{ label: w.hashtags, value: b.hashtags.join(" ") }] : []),
  ];
}
