"use server";

import { cookies } from "next/headers";

import { isLang, LANG_COOKIE, type Lang, langCookieOptions } from "@/lib/i18n/lang";
import { partnersEnabled } from "@/lib/partners/flag";

/** The language switch of the partner pages: it only remembers the choice (the same cookie as the shop). It does not touch the shop's saved language or any page of /app. */
export async function setPartnerLangAction(lang: Lang): Promise<void> {
  if (!partnersEnabled() || !isLang(lang)) return;
  (await cookies()).set(LANG_COOKIE, lang, langCookieOptions());
}
