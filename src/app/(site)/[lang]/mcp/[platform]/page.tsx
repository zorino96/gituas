import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { toolsFor } from "@/lib/mcp/catalog";
import { telegramPublicTools } from "@/lib/site/telegram-tools";
import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { mcpPlatformFor, MCP_UPDATED } from "@/lib/site/content";
import { hasPage, LIVE_LANGS } from "@/lib/site/coverage";
import { isPublicLang, siteUrl, SITE_PLATFORMS, type SitePlatform } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, howToSteps, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { McpPlatformView } from "../../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () =>
  LIVE_LANGS.flatMap((lang) =>
    SITE_PLATFORMS.filter((platform) => hasPage(lang, `/mcp/${platform}`)).map((platform) => ({ lang, platform })),
  );

const isPlatform = (v: string): v is SitePlatform => (SITE_PLATFORMS as readonly string[]).includes(v);

export async function generateMetadata({ params }: { params: Promise<{ lang: string; platform: string }> }): Promise<Metadata> {
  const { lang, platform } = await params;
  if (!isPublicLang(lang) || !isPlatform(platform) || !hasPage(lang, `/mcp/${platform}`)) return {};
  const p = mcpPlatformFor(lang, platform);
  return pageMetadata({ lang, path: `/mcp/${platform}`, title: p.metaTitle, description: p.metaDescription, og: "mcp" });
}

export default async function McpPlatformPage({ params }: { params: Promise<{ lang: string; platform: string }> }) {
  const { lang, platform } = await params;
  if (!isPublicLang(lang) || !isPlatform(platform) || !hasPage(lang, `/mcp/${platform}`)) notFound();
  const c = CHROME[lang];
  const p = mcpPlatformFor(lang, platform);
  const url = siteUrl(lang, `/mcp/${platform}`);
  const aeo = aeoFor(lang, `mcp/${platform}`);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: `/mcp/${platform}`, name: p.title, description: p.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor(`/mcp/${platform}`, `mcp/${platform}`, MCP_UPDATED), speakable: aeoSpeakable(aeo, { answerWords: wordCount(p.intro) }) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            howToSteps({ id: `${url}#howto`, name: p.h1, steps: p.steps, lang }),
            faqPage(p.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.nav.mcp, url: siteUrl(lang, "/mcp") },
              { name: c.platforms[platform], url },
            ]),
          ),
        }}
      />
      <McpPlatformView lang={lang} platform={platform} tools={platform === "telegram" ? telegramPublicTools() : toolsFor(platform)} />
    </>
  );
}
