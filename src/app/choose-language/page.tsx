import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Link from "next/link";

import "@/app/app/app.css";
import { gmFontVars } from "@/app/app/fonts";
import { detectLang } from "@/lib/i18n/detect";
import { afterChoice } from "@/lib/i18n/gate";
import { dirOf, LANGS, type Lang } from "@/lib/i18n/lang";
import { chooseLangAction } from "./actions";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export const metadata: Metadata = { title: "Gituas", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** The question and the button's small line, each in its own language: this page is shown before any language is chosen. */
const WORDS: Record<Lang, { ask: string; go: string }> = {
  ckb: { ask: "زمانەکەت هەڵبژێرە", go: "بەردەوام بە" },
  ar: { ask: "اختر لغتك", go: "متابعة" },
  en: { ask: "Choose your language", go: "Continue" },
};

/**
 * Shown the first time someone opens Gituas with no saved language (the rule is in src/lib/i18n/gate.ts). Three big
 * buttons; the one that matches the browser is only highlighted, never chosen for them. It keeps a one-line English
 * description and the privacy, terms and data-deletion links, so a reviewer or a visitor landing here still sees what Gituas is.
 */
export default async function ChooseLanguagePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const sp = await searchParams;
  const next = afterChoice(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const h = await headers();
  const hint = detectLang({ acceptLanguage: h.get("accept-language"), country: h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry") });
  return (
    <div className={`gm ${gmFontVars}`} dir="ltr" lang="en">
      <main className="gm-auth">
        <div className="gm-card" style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 4px" }}>Gituas</h1>
          <p style={{ margin: "0 0 18px", fontSize: 14, opacity: 0.8 }}>
            Post, reply and sell on Facebook, Instagram, TikTok, YouTube and WhatsApp.
          </p>
          <ul style={{ listStyle: "none", margin: "0 0 16px", padding: 0, display: "grid", gap: 6 }}>
            {LANGS.map((o) => (
              <li key={o.lang} lang={o.lang} dir={dirOf(o.lang)} style={{ fontSize: 14, opacity: 0.85 }}>
                {WORDS[o.lang].ask}
              </li>
            ))}
          </ul>
          <div style={{ display: "grid", gap: 10 }}>
            {LANGS.map((o) => (
              <form key={o.lang} action={chooseLangAction}>
                <input type="hidden" name="lang" value={o.lang} />
                <input type="hidden" name="next" value={next} />
                <button
                  type="submit"
                  lang={o.lang}
                  dir={dirOf(o.lang)}
                  className={`gm-btn block${hint === o.lang ? "" : " quiet"}`}
                  style={{ minHeight: 56, fontSize: 18, justifyContent: "center" }}
                  data-suggested={hint === o.lang ? "true" : undefined}
                >
                  {o.label}
                  <span style={{ fontSize: 12.5, fontWeight: 400, opacity: 0.75, marginInlineStart: 10 }}>{WORDS[o.lang].go}</span>
                </button>
              </form>
            ))}
          </div>
          <nav aria-label="Legal" style={{ marginTop: 20, display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap", fontSize: 12.5 }}>
            <Link href="/privacy" className="gm-link">Privacy</Link>
            <Link href="/terms" className="gm-link">Terms</Link>
            <Link href="/data-deletion" className="gm-link">Data deletion</Link>
          </nav>
        </div>
      </main>
    </div>
  );
}
