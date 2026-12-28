"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { hasPage } from "@/lib/site/coverage";
import { type PartialLang, type PublicLang, type SitePath } from "@/lib/site/langs";
import { remember } from "./lang-links";

const KEY = "gituas-lang-suggest-closed";

/** Whether this browser looks like one in Iraq or one that reads Kurdish or Arabic (a hint only: nothing is redirected). */
export function looksIraqi(timeZone: string | undefined, languages: readonly string[]): boolean {
  if (timeZone === "Asia/Baghdad") return true;
  return languages.some((l) => /^(ckb|ku|ar)(-|$)/i.test(l));
}

/** Spanish or Portuguese when the browser asks for it before English (the first of the three in its list decides). */
export function partialReader(languages: readonly string[]): PartialLang | null {
  for (const l of languages) {
    const found = /^(en|es|pt)(-|$)/i.exec(l)?.[1].toLowerCase();
    if (found) return found === "en" ? null : (found as PartialLang);
  }
  return null;
}

const PARTIAL_WORDS: Record<PartialLang, { lead: string; name: string; region: string; close: string }> = {
  es: { lead: "Leer esta página en", name: "español", region: "Idioma", close: "Cerrar" },
  pt: { lead: "Ler esta página em", name: "português", region: "Idioma", close: "Fechar" },
};

/**
 * A small bar at the bottom of the English pages for visitors who look like they are in Iraq or read Kurdish or
 * Arabic: links to the same page in Sorani and Arabic. It never redirects, never moves the page (fixed position, shown
 * after load), is never shown on the Kurdish and Arabic pages, and stays closed once dismissed (localStorage).
 * The three texts are fixed: each reads in its own language.
 * A Spanish or Portuguese browser is offered that language the same way, where this page exists in it.
 */
export function LangSuggest({ lang }: { lang: PublicLang }) {
  const path = usePathname() || "/en";
  const rest = path.replace(/^\/en(?=\/|$)/, "");
  const [show, setShow] = useState<"iraq" | PartialLang | null>(null);
  useEffect(() => {
    if (lang !== "en") return;
    try {
      if (localStorage.getItem(KEY)) return;
      const languages = navigator.languages ?? [navigator.language];
      if (looksIraqi(Intl.DateTimeFormat().resolvedOptions().timeZone, languages)) return setShow("iraq");
      const partial = partialReader(languages);
      setShow(partial && hasPage(partial, rest as SitePath) ? partial : null);
    } catch {
      /* storage or Intl off: no bar */
    }
  }, [lang, rest]);
  if (!show || lang !== "en") return null;
  const words = show === "iraq" ? null : PARTIAL_WORDS[show];
  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* private mode: closes for this page only */
    }
    setShow(null);
  };
  return (
    <div
      role="region"
      aria-label={words?.region ?? "Language"}
      data-lang-suggest
      style={{
        position: "fixed",
        insetInline: 0,
        bottom: 0,
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 14,
        padding: "10px 16px calc(10px + env(safe-area-inset-bottom))",
        background: "#0b1226",
        borderTop: "1px solid rgba(239,234,219,0.18)",
        color: "#efeadb",
        fontSize: 15,
        lineHeight: 1.4,
      }}
    >
      {words === null ? (
        <>
          <span>Read this page in</span>
          <a href={`/ku${rest}`} hrefLang="ku" lang="ckb" dir="rtl" style={{ color: "#e3b23c", fontWeight: 600 }}>
            کوردی
          </a>
          <a href={`/ar${rest}`} hrefLang="ar" lang="ar" dir="rtl" style={{ color: "#e3b23c", fontWeight: 600 }}>
            العربية
          </a>
        </>
      ) : (
        <>
          <span lang={show}>{words.lead}</span>
          <a href={`/${show}${rest}`} hrefLang={show} lang={show} onClick={() => remember(show as PartialLang, true)} style={{ color: "#e3b23c", fontWeight: 600 }}>
            {words.name}
          </a>
        </>
      )}
      <button type="button" onClick={close} aria-label={words?.close ?? "Close"} style={{ marginInlineStart: 6, background: "none", border: 0, color: "inherit", fontSize: 22, lineHeight: 1, cursor: "pointer", padding: "4px 8px" }}>
        ×
      </button>
    </div>
  );
}
