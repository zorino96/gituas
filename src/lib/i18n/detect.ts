// Which language a visitor who has not chosen one gets: the world reads English by default, Kurdish and Arabic
// browsers get their own language, and Iraq keeps Sorani (the product's home). Pure, so it is easy to test.
//
//   1. In Iraq (country IQ): Sorani, as before. An Erbil shop owner with an English or Arabic Windows keeps the Sorani
//      app; the switch is one tap and the choice is remembered. On the public website only, a browser whose first
//      language is Arabic gets Arabic (Baghdad, Basra and Mosul read the website in Arabic).
//   2. Anywhere else, the first language of Accept-Language that we have decides, in the visitor's own order:
//      ku / ckb -> Sorani, ar -> Arabic, en -> English. German, Turkish, Persian... are not ours and are skipped.
//   3. Nothing we have: the public website reads English; the app (publicSite off) reads English when a country is
//      known and keeps the product default, Sorani, when there is no country at all (a local run).
//
// The country is only a bonus. Hosting no longer adds one (Vercel's x-vercel-ip-country is gone since the move to
// Railway); Cloudflare's cf-ipcountry arrives only if the owner turns the Cloudflare proxy on. A crawler therefore has
// no country and no real Accept-Language: it gets English on the public site, never a guess from its user agent.
// Never branch on the user agent here.

import type { Lang } from "./lang";

export interface LangHints {
  /** The Accept-Language header. */
  acceptLanguage?: string | null;
  /** ISO 3166-1 alpha-2, upper or lower case. */
  country?: string | null;
  /**
   * The public website (not the app): English is the fallback for everyone, and in Iraq a browser whose first language
   * is Arabic gets Arabic. The app keeps Sorani for everyone in Iraq so nobody's screen changes under them.
   */
  publicSite?: boolean;
}

/** The base languages of an Accept-Language header, best first (q-weights respected, ties keep their order). */
export function acceptedLanguages(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = Number(params.map((p) => p.trim()).find((p) => p.startsWith("q="))?.slice(2) ?? "1");
      return { base: tag.trim().toLowerCase().split("-")[0], q: Number.isFinite(q) ? q : 1, i };
    })
    .filter((x) => x.base && x.base !== "*" && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((x) => x.base);
}

/** The site language for a visitor with no saved choice. */
export function detectLang({ acceptLanguage, country, publicSite }: LangHints): Lang {
  const accepted = acceptedLanguages(acceptLanguage);
  if (country?.toUpperCase() === "IQ") return publicSite && accepted[0] === "ar" ? "ar" : "ckb";
  const named = accepted.find((l) => l === "ku" || l === "ckb" || l === "ar" || l === "en");
  if (named === "ku" || named === "ckb") return "ckb";
  if (named === "ar") return "ar";
  if (named === "en") return "en";
  return publicSite || country ? "en" : "ckb";
}
