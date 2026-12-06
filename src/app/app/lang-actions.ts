"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { isLang, LANG_COOKIE, type Lang } from "@/lib/i18n";
import { langCookieOptions } from "@/lib/i18n/lang";
import { MCP_LANG_COOKIE, mcpLangCookieOptions } from "@/lib/i18n/mcp-default";
import { rememberUiLang } from "@/lib/i18n/ui-lang";

/** Remember the language for a year and re-render the shop (and the newsroom pages that share it). */
export async function setLangAction(lang: Lang): Promise<void> {
  if (!isLang(lang)) return;
  (await cookies()).set(LANG_COOKIE, lang, langCookieOptions());
  // The e-mails that are not sent from a request (renewal reminders) go out in this language too.
  await rememberUiLang(lang);
  revalidatePath("/app", "layout");
  revalidatePath("/newsroom", "layout");
}

/**
 * The switch on the pages an AI app sends a person to: it sets only the flow's own cookie (until the browser closes), so the language
 * the person saved for the shop (gm_lang) is never overwritten by connecting an AI app.
 */
export async function setMcpLangAction(lang: Lang): Promise<void> {
  if (!isLang(lang)) return;
  (await cookies()).set(MCP_LANG_COOKIE, lang, mcpLangCookieOptions());
}
