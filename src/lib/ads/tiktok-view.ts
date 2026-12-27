// A TikTok boost brief as the person reads it: labelled rows in their language, shared by the boost screen and the chat.
// Catalogue values show in their language with TikTok's own English label after them (that is what Ads Manager lists).

import type { Lang } from "@/lib/i18n/lang";
import { shownName, tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { formatMoney } from "@/lib/shop/money";
import { planDailyUsd, type TikTokBrief } from "./tiktok-brief";
import { planPlaces } from "./tiktok-catalogue";

export function briefRows(b: TikTokBrief, lang: Lang): { label: string; value: string }[] {
  const w = tiktokAdsWords(lang).boost;
  const n = tiktokAdsWords(lang).names;
  const sep = lang === "en" ? ", " : "، ";
  const usd = planDailyUsd(b);
  const dollars = (n: number) => formatMoney(n * 100, "USD", lang);
  // Outside Iraq: no place to name and no budget, only the number of days.
  const budget = b.noBudget
    ? { label: tiktokAdsWords(lang).create.days, value: String(b.days) }
    : { label: w.budget, value: w.budgetLine(dollars(usd), b.days, dollars(usd * b.days)) };
  return [
    { label: w.goal, value: shownName(n.objective, b.objective, lang) },
    { label: w.places, value: b.noBudget ? w.pickPlaces : planPlaces(b.locations).map((l) => shownName(n.location, l, lang)).join(sep) },
    { label: w.ages, value: b.ageBands.join(sep) },
    { label: w.gender, value: shownName(n.gender, b.gender, lang) },
    { label: w.interests, value: b.interests.length ? b.interests.join(sep) : w.noInterests },
    budget,
    { label: w.adText, value: b.adText },
    ...(b.hashtags.length ? [{ label: w.hashtags, value: b.hashtags.join(" ") }] : []),
  ];
}
