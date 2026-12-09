"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import type { SiteLang } from "@/lib/site/langs";

const KEY = "gituas-lang-suggest-closed";

/** Whether this browser looks like one in Iraq or one that reads Kurdish or Arabic (a hint only: nothing is redirected). */
export function looksIraqi(timeZone: string | undefined, languages: readonly string[]): boolean {
  if (timeZone === "Asia/Baghdad") return true;
  return languages.some((l) => /^(ckb|ku|ar)(-|$)/i.test(l));
}

/**
 * A small bar at the bottom of the English pages for visitors who look like they are in Iraq or read Kurdish or
 * Arabic: links to the same page in Sorani and Arabic. It never redirects, never moves the page (fixed position, shown
 * after load), is never shown on the Kurdish and Arabic pages, and stays closed once dismissed (localStorage).
 * The three texts are fixed: each reads in its own language.
 */
export function LangSuggest({ lang }: { lang: SiteLang }) {
  const path = usePathname() || "/en";
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (lang !== "en") return;
    try {
      if (localStorage.getItem(KEY)) return;
      if (looksIraqi(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.languages ?? [navigator.language])) setShow(true);
    } catch {
      /* storage or Intl off: no bar */
    }
  }, [lang]);
  if (!show || lang !== "en") return null;
  const rest = path.replace(/^\/en(?=\/|$)/, "");
  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* private mode: closes for this page only */
    }
    setShow(false);
  };
  return (
    <div
      role="region"
      aria-label="Language"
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
      <span>Read this page in</span>
      <a href={`/ku${rest}`} hrefLang="ku" lang="ckb" dir="rtl" style={{ color: "#e3b23c", fontWeight: 600 }}>
        کوردی
      </a>
      <a href={`/ar${rest}`} hrefLang="ar" lang="ar" dir="rtl" style={{ color: "#e3b23c", fontWeight: 600 }}>
        العربية
      </a>
      <button type="button" onClick={close} aria-label="Close" style={{ marginInlineStart: 6, background: "none", border: 0, color: "inherit", fontSize: 22, lineHeight: 1, cursor: "pointer", padding: "4px 8px" }}>
        ×
      </button>
    </div>
  );
}
