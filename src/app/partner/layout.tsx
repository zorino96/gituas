import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import "@/app/app/app.css";
import "./partner.css";
import { gmFontVars } from "@/app/app/fonts";
import { dirOf, getLang } from "@/lib/i18n";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { partnersEnabled } from "@/lib/partners/flag";
import { PartnerLangSwitch } from "./lang-switch";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#070a14" };

export async function generateMetadata(): Promise<Metadata> {
  return { title: PARTNER_WORDS[await getLang()].metaTitle, robots: { index: false, follow: false } };
}

/** The partner pages have their own small frame: the brand, the language switch and the page. Nothing of the shop's app is loaded. */
export default async function PartnerLayout({ children }: { children: ReactNode }) {
  if (!partnersEnabled()) notFound();
  const lang = await getLang();
  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <div className="pt-frame">
        <header className="pt-head">
          <p className="gm-brand kufi" dir="ltr">{PARTNER_WORDS[lang].brand}</p>
          <PartnerLangSwitch lang={lang} />
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
