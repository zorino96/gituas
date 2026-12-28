import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { publicTools } from "@/lib/mcp/catalog";
import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { mcpHubFor, mcpUiFor, MCP_UPDATED } from "@/lib/site/content";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, siteUrl } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, howToSteps, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { McpHubView } from "../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("/mcp").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/mcp")) return {};
  const h = mcpHubFor(lang);
  return pageMetadata({ lang, path: "/mcp", title: h.metaTitle, description: h.metaDescription, og: "mcp" });
}

export default async function McpHubPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/mcp")) notFound();
  const c = CHROME[lang];
  const h = mcpHubFor(lang);
  const url = siteUrl(lang, "/mcp");
  const aeo = aeoFor(lang, "mcp");
  const steps = c.connectAi.clients.map((x) => `${x.name}: ${x.how}`);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: "/mcp", name: h.title, description: h.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor("/mcp", "mcp", MCP_UPDATED), speakable: aeoSpeakable(aeo, { answerWords: wordCount(h.answer) }) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            howToSteps({ id: `${url}#howto`, name: c.connectAi.title, steps, lang }),
            faqPage(h.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.nav.mcp, url },
            ]),
          ),
        }}
      />
      <McpHubView lang={lang} tools={publicTools()} />
    </>
  );
}
