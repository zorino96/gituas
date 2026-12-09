import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { toolsFor } from "@/lib/mcp/catalog";
import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { mcpPlatformFor, MCP_UPDATED } from "@/lib/site/content";
import { isSiteLang, MCP_PLATFORMS, siteUrl, SITE_LANGS, type McpPlatform } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, howToSteps, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { McpPlatformView } from "../../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.flatMap((lang) => MCP_PLATFORMS.map((platform) => ({ lang, platform })));

const isPlatform = (v: string): v is McpPlatform => (MCP_PLATFORMS as readonly string[]).includes(v);

export async function generateMetadata({ params }: { params: Promise<{ lang: string; platform: string }> }): Promise<Metadata> {
  const { lang, platform } = await params;
  if (!isSiteLang(lang) || !isPlatform(platform)) return {};
  const p = mcpPlatformFor(lang, platform);
  return pageMetadata({ lang, path: `/mcp/${platform}`, title: p.metaTitle, description: p.metaDescription, og: "mcp" });
}

export default async function McpPlatformPage({ params }: { params: Promise<{ lang: string; platform: string }> }) {
  const { lang, platform } = await params;
  if (!isSiteLang(lang) || !isPlatform(platform)) notFound();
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
      <McpPlatformView lang={lang} platform={platform} tools={toolsFor(platform)} />
    </>
  );
}
