import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { compareFor, compareSlugs } from "@/lib/site/content";
import { isSiteLang, siteUrl, SITE_LANGS } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { CompareView } from "../../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.flatMap((lang) => compareSlugs().map((slug) => ({ lang, slug })));

export async function generateMetadata({ params }: { params: Promise<{ lang: string; slug: string }> }): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) return {};
  const p = compareFor(lang, slug);
  if (!p) return {};
  return pageMetadata({ lang, path: `/compare/${slug}`, title: p.metaTitle, description: p.metaDescription });
}

export default async function ComparePage({ params }: { params: Promise<{ lang: string; slug: string }> }) {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) notFound();
  const p = compareFor(lang, slug);
  if (!p) notFound();
  const c = CHROME[lang];
  const url = siteUrl(lang, `/compare/${slug}`);
  const aeo = aeoFor(lang, `compare/${slug}`);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: `/compare/${slug}`, name: p.h1, description: p.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor(`/compare/${slug}`, `compare/${slug}`, p.updated), speakable: aeoSpeakable(aeo, { answerWords: wordCount(p.answer) }) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            faqPage(p.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: p.h1, url },
            ]),
          ),
        }}
      />
      <CompareView lang={lang} slug={slug} />
    </>
  );
}
