// The language of an AI caption: the language of the draft the person already wrote, else the language of the app's screen. A draft in
// English never comes back in Kurdish. Arabic script is Sorani when it has letters Arabic does not use, otherwise Arabic.
import type { Lang } from "@/lib/i18n/lang";

const LATIN = /[A-Za-z]/g;
const ARABIC_SCRIPT = /[\u0600-\u06FF]/g;
/** Letters of Sorani that Arabic does not use: ە ێ ۆ ڕ ڵ ڤ گ چ پ ژ ۊ. */
const SORANI_ONLY = /[\u06D5\u06CE\u06C6\u0695\u06B5\u06A4\u06AF\u0686\u067E\u0698\u06CA]/;

export function captionLang(draft: string, appLang: Lang): Lang {
  const latin = draft.match(LATIN)?.length ?? 0;
  const arabic = draft.match(ARABIC_SCRIPT)?.length ?? 0;
  if (latin === 0 && arabic === 0) return appLang;
  if (latin > arabic) return "en";
  return SORANI_ONLY.test(draft) ? "ckb" : "ar";
}

export const CAPTION_LANG_NAME: Record<Lang, string> = {
  ckb: "Sorani Kurdish (Arabic script)",
  ar: "Arabic",
  en: "English",
};
