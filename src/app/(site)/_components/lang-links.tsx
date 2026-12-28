"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { hasPage, LIVE_LANGS } from "@/lib/site/coverage";
import { HREFLANG, isSiteLang, SITE_LANG_NAMES, SITE_TO_LANG, type PublicLang, type SitePath } from "@/lib/site/langs";

const COOKIE = "gm_lang";
/** Which website language sits behind gm_lang=en: the app has no Spanish or Portuguese, so gm_lang cannot say it. */
const SITE_COOKIE = "gm_site";

export function remember(lang: PublicLang, overwrite: boolean) {
  try {
    if (!overwrite && document.cookie.split("; ").some((c) => c.startsWith(`${COOKIE}=`))) return;
    const attrs = `path=/; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
    const year = 60 * 60 * 24 * 365;
    document.cookie = `${COOKIE}=${SITE_TO_LANG[lang]}; ${attrs}; max-age=${year}`;
    document.cookie = isSiteLang(lang) ? `${SITE_COOKIE}=; ${attrs}; max-age=0` : `${SITE_COOKIE}=${lang}; ${attrs}; max-age=${year}`;
  } catch {
    /* cookies off: the page still works */
  }
}

/**
 * The same page in each language, as real links (search engines follow them); a click also saves the choice for the app.
 * A language that lacks this page is sent to its home page, never to a missing one.
 */
export function LangLinks({ current }: { current: PublicLang }) {
  const path = usePathname() || `/${current}`;
  // /welcome is "/" in disguise (the visitor's own language): its links go to the home page of each language.
  const rest = path.replace(/^\/(en|ku|ar|es|pt|welcome)(?=\/|$)/, "") as SitePath;
  // A language the visitor reads a page in is the language the app should open in (unless they chose another).
  useEffect(() => remember(current, false), [current]);
  return (
    <nav className="site-langs" aria-label="Language">
      {LIVE_LANGS.filter((l) => hasPage(l, rest) || hasPage(l, "")).map((l) => (
        <Link key={l} href={`/${l}${hasPage(l, rest) ? rest : ""}`} hrefLang={HREFLANG[l]} lang={HREFLANG[l]} aria-current={l === current ? "true" : undefined} onClick={() => remember(l, true)}>
          {SITE_LANG_NAMES[l]}
        </Link>
      ))}
    </nav>
  );
}
