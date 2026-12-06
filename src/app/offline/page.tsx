import type { Metadata } from "next";

import { dict, getLang, dirOf } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { HtmlLang } from "../(site)/_components/html-lang";

export const metadata: Metadata = { title: "Gituas", robots: { index: false, follow: false } };

// Shown when a page cannot load without a connection. Static: no data, no session, nothing cached beyond the shell.
export default async function OfflinePage() {
  const lang = await getLang();
  const t = dict(lang);
  return (
    <LangProvider lang={lang}>
      <HtmlLang lang={lang} dir={dirOf(lang)} />
      <main dir={dirOf(lang)} lang={lang} style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", boxSizing: "border-box", background: "#fafafa", color: "#09090b", fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
        <div style={{ maxWidth: 360 }}>
          <p style={{ fontSize: 18, fontWeight: 600, margin: "0 0 8px" }}>{t.layout.offline.title}</p>
          <p style={{ fontSize: 15, margin: "0 0 20px", lineHeight: 1.6 }}>{t.layout.offline.body}</p>
          <a href="/app/assistant" style={{ display: "inline-block", minHeight: 44, lineHeight: "44px", padding: "0 20px", borderRadius: 999, background: "#09090b", color: "#fafafa", textDecoration: "none" }}>
            {t.layout.offline.retry}
          </a>
        </div>
      </main>
    </LangProvider>
  );
}
