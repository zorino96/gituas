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
import { MCP_LANG_COOKIE, mcpFlowReferer, mcpLangFrom } from "./mcp-default";

export { dirOf, isLang, LANG_COOKIE, LANGS, type Lang } from "./lang";
export type { Dict };

export const DEFAULT_LANG: Lang = "ckb";

/** The dictionary for a language. */
export function dict(lang: Lang): Dict {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}

/**
 * The language of this request, server only: the gm_lang cookie when the visitor chose one, else the browser's
 * Accept-Language and country (English for the world, Sorani at home in Iraq; rules in ./detect.ts, and the country is only the optional cf-ipcountry header).
 *
 * `mcpFlow: true` is for the pages an AI app sends a person to (see ./mcp-default.ts): the flow's own gm_lang_mcp cookie, else English,
 * and the saved gm_lang is neither read nor written there.
 */
export async function getLang(opts: { publicSite?: boolean; mcpFlow?: boolean } = {}): Promise<Lang> {
  if (opts.mcpFlow) return mcpLangFrom((await cookies()).get(MCP_LANG_COOKIE)?.value);
  const v = (await cookies()).get(LANG_COOKIE)?.value;
  if (isLang(v)) return v;
  try {
    const h = await headers();
    return detectLang({ acceptLanguage: h.get("accept-language"), country: h.get("cf-ipcountry"), publicSite: opts.publicSite });
  } catch {
    return DEFAULT_LANG;
  }
}

/** Whether a server action was started from a page of an AI app's connect flow (or a sign-in leading into it), judged by the page's address in the Referer. */
export async function inMcpFlowRequest(): Promise<boolean> {
  try {
    return mcpFlowReferer((await headers()).get("referer"));
  } catch {
    return false;
  }
}
