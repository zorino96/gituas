import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { featureFor, featureSlugs } from "@/lib/site/content";
import { isSiteLang, siteUrl, SITE_LANGS } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, howToSteps, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { FeatureView } from "../../../_components/mcp-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.flatMap((lang) => featureSlugs().map((slug) => ({ lang, slug })));

export async function generateMetadata({ params }: { params: Promise<{ lang: string; slug: string }> }): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) return {};
  const f = featureFor(lang, slug);
  if (!f) return {};
  return pageMetadata({ lang, path: `/features/${slug}`, title: f.metaTitle, description: f.metaDescription });
}

export default async function FeaturePageRoute({ params }: { params: Promise<{ lang: string; slug: string }> }) {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) notFound();
  const f = featureFor(lang, slug);
  if (!f) notFound();
  const c = CHROME[lang];
  const url = siteUrl(lang, `/features/${slug}`);
  const aeo = aeoFor(lang, `features/${slug}`);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: `/features/${slug}`, name: f.h1, description: f.metaDescription, mainEntityId: `${url}#faq`, dateModified: modifiedFor(`/features/${slug}`, `features/${slug}`, f.updated), speakable: aeoSpeakable(aeo, { answerWords: wordCount(f.answer) }) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            howToSteps({ id: `${url}#howto`, name: f.h1, steps: f.steps, lang }),
            faqPage(f.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: f.h1, url },
            ]),
          ),
        }}
      />
      <FeatureView lang={lang} slug={slug} />
    </>
  );
}
