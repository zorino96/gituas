// The language codes, with nothing else, so client and server code can share them.

export type Lang = "ckb" | "ar" | "en";

/** Every UI language, each named in itself, in the order the switches show them. */
export const LANGS: readonly { lang: Lang; label: string }[] = [
  { lang: "ckb", label: "کوردی" },
  { lang: "ar", label: "العربية" },
  { lang: "en", label: "English" },
];

/** English reads left to right; Sorani and Arabic right to left. */
export function dirOf(lang: Lang): "ltr" | "rtl" {
  return lang === "en" ? "ltr" : "rtl";
}

export const LANG_COOKIE = "gm_lang";

/** How the language cookie is written everywhere (the switchers, the chooser page, the newsroom hand-off): a year, readable on every page. */
export function langCookieOptions(): { sameSite: "lax"; secure: boolean; path: string; maxAge: number } {
  return { sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 };
}

export function isLang(v: unknown): v is Lang {
  return v === "ckb" || v === "ar" || v === "en";
}
