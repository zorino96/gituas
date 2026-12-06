"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { isLang, LANG_COOKIE, type Lang } from "@/lib/i18n";
import { langCookieOptions } from "@/lib/i18n/lang";

/** Remember the language for a year and re-render the shop (and the newsroom pages that share it). */
export async function setLangAction(lang: Lang): Promise<void> {
  if (!isLang(lang)) return;
  (await cookies()).set(LANG_COOKIE, lang, langCookieOptions());
  revalidatePath("/app", "layout");
  revalidatePath("/newsroom", "layout");
}
