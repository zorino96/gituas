"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { ERROR_WORDS } from "@/lib/i18n/error-words";
import { dirOf, isLang, LANG_COOKIE, type Lang } from "@/lib/i18n/lang";

const noop = () => () => {};
/** The language the visitor saved (the gm_lang cookie), read in the browser; English on the server and until the page hydrates. */
function savedLang(): Lang {
  const m = document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`));
  const v = m?.slice(LANG_COOKIE.length + 1);
  return isLang(v) ? v : "en";
}

export function NotFoundScreen() {
  const lang = useSyncExternalStore(noop, savedLang, () => "en" as Lang);
  const w = ERROR_WORDS[lang];
  return (
    <main dir={dirOf(lang)} lang={lang} style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, boxSizing: "border-box", textAlign: "center", background: "#fafafa", color: "#09090b", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 380 }}>
        <p style={{ fontSize: 20, fontWeight: 600, margin: "0 0 8px" }}>{w.notFoundTitle}</p>
        <p style={{ fontSize: 15, margin: "0 0 20px", lineHeight: 1.7, opacity: 0.8 }}>{w.notFoundBody}</p>
        <Link href="/" style={{ display: "inline-block", minHeight: 44, lineHeight: "44px", padding: "0 22px", borderRadius: 999, background: "#09090b", color: "#fafafa", textDecoration: "none", fontSize: 15 }}>
          {w.home}
        </Link>
      </div>
    </main>
  );
}
