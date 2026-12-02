import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { McpConnect } from "@/components/mcp-connect";
import { CHROME } from "@/lib/site/chrome";
import { isSiteLang, siteUrl, SITE_LANGS } from "@/lib/site/langs";
import { breadcrumbs, graph, organization, pageMetadata } from "@/lib/site/seo";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.map((lang) => ({ lang }));

const MCP_URL = "https://gituas.com/mcp";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isSiteLang(lang)) return {};
  const c = CHROME[lang].connectAi;
  return pageMetadata({ lang, path: "/connect-ai", title: c.metaTitle, description: c.metaDescription });
}

export default async function ConnectAiPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isSiteLang(lang)) notFound();
  const chrome = CHROME[lang];
  const c = chrome.connectAi;
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: graph(
            organization(),
            { "@type": "WebPage", name: c.title, description: c.metaDescription, url: siteUrl(lang, "/connect-ai"), inLanguage: lang },
            breadcrumbs([
              { name: chrome.home, url: siteUrl(lang) },
              { name: c.title, url: siteUrl(lang, "/connect-ai") },
            ]),
          ),
        }}
      />
      <section className="site-section site-wrap site-article">
        <h1>{c.title}</h1>
        <p>{c.intro}</p>
        <h2>{c.urlTitle}</h2>
        <p dir="ltr" style={{ textAlign: "start", overflowWrap: "anywhere" }}>
          <code>{MCP_URL}</code>
        </p>
        <p>{c.urlNote}</p>
        <McpConnect lang={lang === "ku" ? "ckb" : lang} />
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
        <ul>
          {c.tools.map((t) => (
            <li key={t.name}>
              <code dir="ltr">{t.name}</code>: {t.text}
            </li>
          ))}
        </ul>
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
        <p>{c.privacy}</p>
        <p>
          <a href="/login">{c.start}</a>
        </p>
      </section>
    </>
  );
}
