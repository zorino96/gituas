"use client";

import { useEffect } from "react";

import { useCookieLang } from "@/lib/i18n/cookie-lang";
import { ERROR_WORDS } from "@/lib/i18n/error-words";
import { dirOf } from "@/lib/i18n/lang";
import { sendFaultBeacon } from "@/lib/ops/beacon";

/** A page crashed: say so in the visitor's language and offer a retry. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = useCookieLang();
  const w = ERROR_WORDS[lang];
  useEffect(() => {
    console.error(error);
    sendFaultBeacon(error);
  }, [error]);
  return (
    <main dir={dirOf(lang)} lang={lang} style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, boxSizing: "border-box", textAlign: "center", background: "#fafafa", color: "#09090b", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 380 }}>
        <p style={{ fontSize: 20, fontWeight: 600, margin: "0 0 8px" }}>{w.errorTitle}</p>
        <p style={{ fontSize: 15, margin: "0 0 20px", lineHeight: 1.7, opacity: 0.8 }}>{w.errorBody}</p>
        <button type="button" onClick={() => reset()} style={{ minHeight: 44, padding: "0 22px", borderRadius: 999, border: 0, background: "#09090b", color: "#fafafa", fontSize: 15, cursor: "pointer" }}>
          {w.retry}
        </button>
      </div>
    </main>
  );
}
