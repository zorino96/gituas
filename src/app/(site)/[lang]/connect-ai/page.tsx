import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { McpConnect } from "@/components/mcp-connect";
import { publicTools } from "@/lib/mcp/catalog";
import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { CONNECT_WORDS_ES } from "@/lib/site/chrome.es";
import { CONNECT_WORDS_PT } from "@/lib/site/chrome.pt";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, isSiteLang, MCP_PLATFORMS, SITE_TO_LANG, sitePath, siteUrl } from "@/lib/site/langs";
import { telegramPublicTools } from "@/lib/site/telegram-tools";
import { pricingFacts } from "@/lib/site/pricing";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, howToSteps, pageGraph, pageMetadata, webPage } from "@/lib/site/seo";
import { AeoSection, RelatedAnswers } from "../../_components/aeo-views";
import { Faq } from "../../_components/views";
import { AlsoListed, ClaudeDirectoryBadge, MCP_URL, ToolList } from "../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("/connect-ai").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/connect-ai")) return {};
  const c = CHROME[lang].connectAi;
  return pageMetadata({ lang, path: "/connect-ai", title: c.metaTitle, description: c.metaDescription, og: "connect-ai" });
}

/** The sentences of a client's instructions, one step each. */
const stepsOf = (how: string): string[] => how.split(/(?<=[.؛۔])\s+/).map((s) => s.trim()).filter(Boolean);

export default async function ConnectAiPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/connect-ai")) notFound();
  const chrome = CHROME[lang];
  const c = chrome.connectAi;
  const url = siteUrl(lang, "/connect-ai");
  const tools = publicTools();
  const telegramTools = telegramPublicTools();
  const faq = c.faq(pricingFacts());
  const aeo = aeoFor(lang, "connect-ai");
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: "/connect-ai", name: c.title, description: c.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor("/connect-ai", "connect-ai"), speakable: aeoSpeakable(aeo) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            ...c.clients.map((x) => howToSteps({ id: `${url}#howto-${x.name.toLowerCase().replace(/\s+/g, "-")}`, name: c.howTo(x.name), steps: stepsOf(x.how), lang })),
            faqPage(faq, `${url}#faq`),
            breadcrumbs([
              { name: chrome.home, url: siteUrl(lang) },
              { name: c.title, url },
            ]),
          ),
        }}
      />
      <section className="site-section site-wrap site-article">
        <h1>{c.title}</h1>
        <p>{c.intro}</p>
        {chrome.appNote && <p className="site-note">{chrome.appNote}</p>}
        <ClaudeDirectoryBadge lang={lang} />
        <AlsoListed lang={lang} />
        <AeoSection lang={lang} aeo={aeo} howTo={false} />
        <h2>{c.urlTitle}</h2>
        <p dir="ltr" style={{ textAlign: "start", overflowWrap: "anywhere" }}>
          <code>{MCP_URL}</code>
        </p>
        <p>{c.urlNote}</p>
        {/* The app's word files have no Spanish or Portuguese: those two come from the website's. */}
        <McpConnect lang={SITE_TO_LANG[lang]} words={lang === "es" ? CONNECT_WORDS_ES : lang === "pt" ? CONNECT_WORDS_PT : undefined} />
        <h2>{c.clientsTitle}</h2>
        <ul>
          {c.clients.map((x) => (
            <li key={x.name}>
              <strong>{x.name}</strong>: <bdi>{x.how}</bdi>
            </li>
          ))}
        </ul>
        <h2>{c.permsTitle}</h2>
        <ul>
          {c.perms.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <h2>{c.toolsTitle}</h2>
        <p>{c.toolsIntro(tools.length)}</p>
        {[...MCP_PLATFORMS, "general" as const].map((p) => (
          <section key={p}>
            <h3>{chrome.platforms[p]}</h3>
            <ToolList lang={lang} tools={tools.filter((t) => t.platform === p)} />
            {p !== "general" && hasPage(lang, `/mcp/${p}`) && (
              <p>
                <Link href={sitePath(lang, `/mcp/${p}`)}>{c.allTools(chrome.platforms[p])}</Link>
              </p>
            )}
          </section>
        ))}
        <section>
          <h3>{chrome.platforms.telegram}</h3>
          <p>{c.telegramTools(telegramTools.length)}</p>
          <ToolList lang={lang} tools={telegramTools} />
          {hasPage(lang, "/mcp/telegram") && (
            <p>
              <Link href={sitePath(lang, "/mcp/telegram")}>{c.allTools(chrome.platforms.telegram)}</Link>
            </p>
          )}
        </section>
        {hasPage(lang, "/mcp") && (
          <p>
            <Link href={sitePath(lang, "/mcp")}>{c.hubLink}</Link>
          </p>
        )}
        <h2>{c.rulesTitle}</h2>
        <ul>
          {c.rules.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <h2>{c.cannotTitle}</h2>
        <ul>
          {c.cannot.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        <Faq title={c.faqTitle} items={faq} />
        <RelatedAnswers lang={lang} pageKey="connect-ai" />
        <p>{c.privacy}</p>
        <p>
          {/* The app has no Spanish or Portuguese: the sign-in page is asked for English. */}
          <a href={isSiteLang(lang) ? "/login" : `/login?lang=${SITE_TO_LANG[lang]}`}>{c.start}</a>
        </p>
      </section>
    </>
  );
}
