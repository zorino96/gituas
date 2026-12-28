import Link from "next/link";
import type { ComponentProps } from "react";

import { hasPage } from "@/lib/site/coverage";
import { isSiteLang, sitePath, type PublicLang, type SitePath } from "@/lib/site/langs";

/** The app reads ?lang= on a first visit: a Spanish or Portuguese reader gets it in English, without being asked. */
export const signupHref = (lang: PublicLang) => (isSiteLang(lang) ? "/signup?next=/app" : "/signup?next=/app&lang=en");

/** A link to a public page, left out where this language does not have that page (es and pt have only some). */
export function PageLink({ lang, path, ...rest }: { lang: PublicLang; path: SitePath } & Omit<ComponentProps<typeof Link>, "href" | "lang">) {
  return hasPage(lang, path) ? <Link href={sitePath(lang, path)} {...rest} /> : null;
}
