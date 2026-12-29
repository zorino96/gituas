"use client";

import { useEffect } from "react";

import { useCookieLang } from "@/lib/i18n/cookie-lang";
import { ERROR_WORDS } from "@/lib/i18n/error-words";
import { dirOf } from "@/lib/i18n/lang";
import { sendFaultBeacon } from "@/lib/ops/beacon";

/** The last resort when even the root layout fails: it brings its own <html>, so it shares nothing with the rest of the app. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const lang = useCookieLang();
  const w = ERROR_WORDS[lang];
  useEffect(() => {
    sendFaultBeacon(error);
  }, [error]);
  return (
    <html lang={lang} dir={dirOf(lang)}>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#fafafa", color: "#09090b" }}>
        <main style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, boxSizing: "border-box", textAlign: "center" }}>
          <div style={{ maxWidth: 380 }}>
            <p style={{ fontSize: 20, fontWeight: 600, margin: "0 0 8px" }}>{w.errorTitle}</p>
            <p style={{ fontSize: 15, margin: "0 0 20px", lineHeight: 1.7, opacity: 0.8 }}>{w.errorBody}</p>
            <button type="button" onClick={() => reset()} style={{ minHeight: 44, padding: "0 22px", borderRadius: 999, border: 0, background: "#09090b", color: "#fafafa", fontSize: 15, cursor: "pointer" }}>
              {w.retry}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
