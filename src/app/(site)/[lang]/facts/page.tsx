import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { toolCount } from "@/lib/mcp/catalog";
import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { FACTS_UPDATED, factsFor } from "@/lib/site/content";
import { isSiteLang, siteUrl, SITE_LANGS } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { FactsView } from "../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isSiteLang(lang)) return {};
  const f = factsFor(lang, toolCount());
  return pageMetadata({ lang, path: "/facts", title: f.metaTitle, description: f.metaDescription, og: "facts" });
}

export default async function FactsPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isSiteLang(lang)) notFound();
  const c = CHROME[lang];
  const f = factsFor(lang, toolCount());
  const url = siteUrl(lang, "/facts");
  const aeo = aeoFor(lang, "facts");
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: "/facts", name: f.h1, description: f.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor("/facts", "facts", FACTS_UPDATED), speakable: aeoSpeakable(aeo, { answerWords: wordCount(f.intro) }) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            faqPage(f.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.nav.facts, url },
            ]),
          ),
        }}
      />
      <FactsView lang={lang} tools={toolCount()} />
    </>
  );
}
