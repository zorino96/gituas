"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { chooserUrl, resolveChoice } from "@/lib/i18n/gate";
import { LANG_COOKIE, langCookieOptions } from "@/lib/i18n/lang";
import { rememberUiLang } from "@/lib/i18n/ui-lang";

/**
 * The language chooser's buttons: remember the language for a year and go on to the page the visitor asked for.
 * `next` is only ever a path on this site (anything else becomes the front page), and an unknown language
 * shows the chooser again instead of saving anything.
 */
export async function chooseLangAction(formData: FormData): Promise<void> {
  const { lang, target } = resolveChoice(formData.get("lang"), formData.get("next"));
  if (!lang) redirect(chooserUrl(target, ""));
  (await cookies()).set(LANG_COOKIE, lang, langCookieOptions());
  // Signed in already (the chooser can be opened by a person who cleared cookies): remember it for the reminder e-mails too.
  await rememberUiLang(lang);
  redirect(target);
}
