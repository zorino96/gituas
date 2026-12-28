import Link from "next/link";

import "@/app/(site)/site.css";
import { gmFontVars } from "@/app/app/fonts";
import { dirOf } from "@/lib/i18n/lang";
import { CHROME } from "@/lib/site/chrome";
import { hasPage } from "@/lib/site/coverage";
import { DOC_LANG, isSiteLang, SITE_TO_LANG, sitePath, type PublicLang } from "@/lib/site/langs";
import { SOCIAL_PROFILES } from "@/lib/site/profiles";
import { HtmlLang } from "./html-lang";
import { LangLinks } from "./lang-links";
import { PageLink, signupHref } from "./page-link";

/** The frame of every public page: header with the language links, the page, a footer with the legal links. */
export function SiteFrame({ lang, children }: { lang: PublicLang; children: React.ReactNode }) {
  const c = CHROME[lang];
  const home = sitePath(lang);
  // The legal pages are published in English at the root; only Kurdish and Arabic have translations.
  const full = isSiteLang(lang);
  const legal = (path: "/privacy" | "/terms" | "/data-deletion") => (lang === "en" || !full ? path : sitePath(lang, path));
  const legalLang = full ? undefined : "en";

  return (
    <div className={`site ${gmFontVars}`} dir={dirOf(SITE_TO_LANG[lang])} lang={DOC_LANG[lang]} data-lang={lang}>
      <HtmlLang lang={DOC_LANG[lang]} dir={dirOf(SITE_TO_LANG[lang])} />
      <a className="site-skip" href="#main">
        {c.nav.skip}
      </a>
      <header className="site-head">
        <div className="site-wrap site-head-row">
          <Link href={home} className="site-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/gituas-mark-68.png" alt="" width={34} height={34} />
            <span>{c.brand}</span>
          </Link>
          <nav className="site-nav" aria-label="Main">
            <PageLink lang={lang} path="/mcp">{c.nav.mcp}</PageLink>
            <PageLink lang={lang} path="/connect-ai">{c.footer.connectAi}</PageLink>
            {hasPage(lang, "") && <Link href={`${home}#features`}>{c.nav.features}</Link>}
            <PageLink lang={lang} path="/guides">{c.nav.guides}</PageLink>
            <PageLink lang={lang} path="/pricing">{c.nav.pricing}</PageLink>
            <PageLink lang={lang} path="/about">{c.nav.about}</PageLink>
          </nav>
          <LangLinks current={lang} />
          <div className="site-head-cta">
            <Link href="/login?next=/app" className="site-btn quiet" prefetch={false}>
              {c.nav.signIn}
            </Link>
            <Link href={signupHref(lang)} className="site-btn" prefetch={false}>
              {c.nav.start}
            </Link>
          </div>
        </div>
      </header>

      <main id="main">{children}</main>

      <footer className="site-foot">
        <div className="site-wrap site-foot-grid">
          <div>
            <p className="site-foot-brand">{c.brand}</p>
            <p className="site-foot-note">{c.footer.tagline}</p>
          </div>
          <nav aria-label={c.footer.product}>
            <p className="site-foot-h">{c.footer.product}</p>
            <PageLink lang={lang} path="/mcp">{c.nav.mcp}</PageLink>
            <PageLink lang={lang} path="/connect-ai">{c.footer.connectAi}</PageLink>
            {hasPage(lang, "") && <Link href={`${home}#features`}>{c.nav.features}</Link>}
            <PageLink lang={lang} path="/guides">{c.nav.guides}</PageLink>
            <PageLink lang={lang} path="/pricing">{c.nav.pricing}</PageLink>
            <PageLink lang={lang} path="/about">{c.nav.about}</PageLink>
            <PageLink lang={lang} path="/facts">{c.nav.facts}</PageLink>
          </nav>
          <nav aria-label={c.footer.legal}>
            <p className="site-foot-h">{c.footer.legal}</p>
            <Link href={legal("/privacy")} hrefLang={legalLang}>
              {c.footer.privacy}
            </Link>
            <Link href={legal("/terms")} hrefLang={legalLang}>
              {c.footer.terms}
            </Link>
            <Link href={legal("/data-deletion")} hrefLang={legalLang}>
              {c.footer.dataDeletion}
            </Link>
            {c.legalNote && <p className="site-foot-note">{c.legalNote}</p>}
          </nav>
        </div>
        {SOCIAL_PROFILES.length > 0 && (
          <p className="site-wrap site-copy">
            {SOCIAL_PROFILES.map((u) => (
              <a key={u} href={u} rel="me noopener" style={{ marginInlineEnd: 12 }}>
                {new URL(u).hostname.replace(/^www\./, "")}
              </a>
            ))}
          </p>
        )}
        <p className="site-wrap site-copy">© 2026 {c.footer.rights}</p>
      </footer>
    </div>
  );
}
