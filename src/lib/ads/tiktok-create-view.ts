// A TikTok campaign's terms, results and errors as the person reads them, in their language: shared by the Boost page's confirm
// screen and the chat's card, so both show exactly the same lines. Pure (types only from tiktok-create.ts and tiktok-terms.ts).

import type { Lang } from "@/lib/i18n/lang";
import { shownName, tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { formatMoney } from "@/lib/shop/money";
import type { CampaignView, CreateError, ErrorInfo } from "./tiktok-create";
import type { TikTokCampaignTerms } from "./tiktok-terms";
import { DEFAULT_ZONE, validZone, zoneOffsetMs } from "./tiktok-zone";

const money = (major: number | undefined, currency: string | undefined, lang: Lang) =>
  formatMoney(Math.round((major ?? 0) * 100), (currency || "USD").toUpperCase(), lang);

/** The sentence for an error, in the person's language, with its numbers filled in. */
export function createErrorText(lang: Lang, error: CreateError, info: ErrorInfo = {}): string {
  const e = tiktokAdsWords(lang).create.errors;
  switch (error) {
    case "currency":
      return e.currency(info.currency || "?");
    case "below_min":
      return e.below_min(money(info.min, info.currency, lang));
    case "above_max":
      return e.above_max(money(info.max, info.currency, lang));
    case "code_expires":
      return e.code_expires(info.date ?? "", info.days ?? 1);
    case "attempts":
      return e.attempts(info.max ?? 5);
    case "other":
      return e.other((info.message ?? "").slice(0, 200) || "?");
    default:
      return e[error];
  }
}

/** The confirm screen's lines: every number final, in the ad account's currency only. */
export function termsLines(t: TikTokCampaignTerms, lang: Lang): { label: string; value: string }[] {
  const w = tiktokAdsWords(lang);
  const c = w.create;
  const sep = lang === "en" ? ", " : "، ";
  const daily = formatMoney(t.dailyMinor, t.currency, lang);
  const who = [
    t.places.map((p) => shownName(w.names.location, p.label, lang)).join(sep),
    `${w.boost.ages}: ${t.ages.join(sep)}`,
    shownName(w.names.gender, t.gender, lang),
    ...(t.interests.length ? [t.interests.map((i) => i.label).join(sep)] : []),
  ].join(" · ");
  const dropped = [...t.droppedPlaces.map((p) => shownName(w.names.location, p, lang)), ...t.droppedInterests];
  // Dates in Baghdad time read as before; an ad account in another zone names its zone (TikTok counts the days there).
  const zone = validZone(t.zone) ?? DEFAULT_ZONE;
  const startMs = Date.parse(`${t.startUtc.replace(" ", "T")}Z`);
  const baghdad = zone === DEFAULT_ZONE || (Number.isFinite(startMs) && zoneOffsetMs(zone, startMs) === zoneOffsetMs(DEFAULT_ZONE, startMs));
  return [
    { label: c.adAccount, value: `${t.advertiserName} (${t.currency})` },
    { label: c.goal, value: shownName(w.names.objective, t.objectiveLabel, lang) },
    { label: c.budgetLabel, value: c.budgetLine(daily, t.days) },
    { label: c.most, value: formatMoney(t.totalMinor, t.currency, lang) },
    { label: c.dates, value: c.datesLine(t.startDay, t.endDay, baghdad ? undefined : t.timezone || zone) },
    { label: c.who, value: who },
    ...(dropped.length ? [{ label: c.notAvailable, value: dropped.join(sep) }] : []),
    { label: c.post, value: `${t.post.caption || c.noCaption} (${t.via === "code" ? c.postCode : c.postLinked}: ${t.identity.name})` },
    // A plan made outside Iraq suggested no amount.
    ...(t.planDailyIqd ? [{ label: w.boost.resultTitle, value: c.planSuggested(formatMoney(t.planDailyIqd, "IQD", lang)) }] : []),
  ];
}

/** One sentence about a create attempt: created (paused), left partly at TikTok, or failed. */
export function resultText(lang: Lang, row: CampaignView, error?: CreateError | null, info?: ErrorInfo): string {
  const c = tiktokAdsWords(lang).create;
  if (row.status === "CREATED") return `${c.resultTitle} ${c.idsLine(row.campaignId ?? "-", row.adgroupId ?? "-", row.adId ?? "-")}. ${c.switchOn}`;
  const why = createErrorText(lang, error ?? row.error ?? "server", info);
  const kind = error ?? row.error;
  if (row.status === "PARTIAL" && kind === "still_on") return row.campaignId ? `${why} (${row.campaignId})` : why;
  if (row.status === "PARTIAL") return row.campaignId && kind !== "unsure" ? `${why} ${c.partial(row.campaignId)}` : c.errors.unsure;
  return why;
}
