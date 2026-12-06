import { cookies } from "next/headers";
import Link from "next/link";

import { ERROR_WORDS } from "@/lib/i18n/error-words";
import { dirOf, isLang, LANG_COOKIE } from "@/lib/i18n/lang";

/** An address that leads nowhere, in the visitor's saved language (English when none is saved). */
export default async function NotFound() {
  const saved = (await cookies()).get(LANG_COOKIE)?.value;
  const lang = isLang(saved) ? saved : "en";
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
