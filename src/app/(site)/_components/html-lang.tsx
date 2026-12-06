"use client";

import { useLayoutEffect } from "react";

/**
 * Sets lang and dir on the root <html> element. The root layout cannot read the language without making every
 * static page dynamic, so the page that knows it (site frame, offline page) sets it here, before first paint.
 */
export function HtmlLang({ lang, dir }: { lang: string; dir: "ltr" | "rtl" }) {
  useLayoutEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = dir;
  }, [lang, dir]);
  return null;
}
