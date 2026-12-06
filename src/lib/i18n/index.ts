/**
 * The UI language of the shop and the newsroom: Sorani Kurdish ("ckb", the default), Arabic ("ar")
 * or English ("en"). English is laid out left to right: wrappers take `dir={dirOf(lang)}`.
 *
 *   Server component / action:   const t = dict(await getLang());     t.home.title
 *   Client component:            const t = useT();                    (import from "@/lib/i18n/client")
 *   Current language code:       useLang()  (client)  or  await getLang()  (server)
 *   Switch language:             setLangAction("ar")  (src/app/app/lang-actions.ts) — sets the
 *                                gm_lang cookie for a year and refreshes the layout.
 *
 * First visit: src/proxy.ts sends a person with no gm_lang cookie to /choose-language before the shop's entrances
 * (rules, exemptions and crawlers in ./gate.ts), so on those pages the cookie is always there; the detect fallback below
 * serves crawlers, the exempt pages (public website, legal pages, MCP pages) and the chooser's highlighted hint.
 *
 * The dictionaries are plain objects in ckb.ts and ar.ts with identical keys, grouped by screen
 * (`t.nav.today`, `t.comments.empty`). Text with a variable is a function: `t.time.minutes(5)`.
 * To add text: add the key to ckb.ts AND ar.ts (ar is typed `Dict`, so tsc rejects a missing
 * key; tests/i18n also checks every value is non-empty and the Arabic has no Kurdish-only letters).
 *
 * Helpers that format text outside React (ago, kuDate, friendlyError in app/format.ts) take the
 * dictionary as an optional last argument and default to Sorani.
 *
 * The newsroom follows the same cookie: its own screens take their text from `t.nr.*` (one file
 * per area in ./nr/), and the shop pages it re-exports (comments, messages, publish, insights,
 * settings) are wrapped in the newsroom shell's LangProvider. News content itself (drafts, cards,
 * captions) stays in the desk's language, Sorani, whatever the UI language.
 *
 * This file imports next/headers, so client components must import from "./client", not here
 * (type-only imports from here are fine).
 */
import { cookies, headers } from "next/headers";

import { ar } from "./ar";
import { ckb, type Dict } from "./ckb";
import { detectLang } from "./detect";
import { en } from "./en";
import { isLang, LANG_COOKIE, type Lang } from "./lang";

export { dirOf, isLang, LANG_COOKIE, LANGS, type Lang } from "./lang";
export type { Dict };

export const DEFAULT_LANG: Lang = "ckb";

/** The dictionary for a language. */
export function dict(lang: Lang): Dict {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}

/**
 * The language of this request, server only: the gm_lang cookie when the visitor chose one, else the browser's
 * Accept-Language and country (English for the world, Sorani at home in Iraq; rules in ./detect.ts).
 */
export async function getLang(opts: { publicSite?: boolean } = {}): Promise<Lang> {
  const v = (await cookies()).get(LANG_COOKIE)?.value;
  if (isLang(v)) return v;
  try {
    const h = await headers();
    return detectLang({ acceptLanguage: h.get("accept-language"), country: h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry"), arabicInIraq: opts.publicSite });
  } catch {
    return DEFAULT_LANG;
  }
}
