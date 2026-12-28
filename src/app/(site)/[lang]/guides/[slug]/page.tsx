import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, guideAllowsAeoHowTo, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { CONTENT_UPDATED, guideFor, guideSlugsFor } from "@/lib/site/content";
import { hasPage, LIVE_LANGS } from "@/lib/site/coverage";
import { isPublicLang, siteUrl } from "@/lib/site/langs";
import { aeoNodes, aeoSpeakable, article, breadcrumbs, faqPage, howTo, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { GuideView } from "../../../_components/views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () =>
  LIVE_LANGS.flatMap((lang) =>
    guideSlugsFor(lang)
      .filter((slug) => hasPage(lang, `/guides/${slug}`))
      .map((slug) => ({ lang, slug })),
  );

export async function generateMetadata({ params }: { params: Promise<{ lang: string; slug: string }> }): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, `/guides/${slug}`)) return {};
  const g = guideFor(lang, slug);
  if (!g) return {};
  return pageMetadata({ lang, path: `/guides/${slug}`, title: g.metaTitle, description: g.metaDescription, type: "article" });
}

export default async function GuidePage({ params }: { params: Promise<{ lang: string; slug: string }> }) {
  const { lang, slug } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, `/guides/${slug}`)) notFound();
  const g = guideFor(lang, slug);
  if (!g) notFound();
  const c = CHROME[lang];
  const url = siteUrl(lang, `/guides/${slug}`);
  const aeo = aeoFor(lang, `guides/${slug}`);
  const modified = modifiedFor(`/guides/${slug}`, `guides/${slug}`, g.updated ?? CONTENT_UPDATED);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: `/guides/${slug}`, name: g.title, description: g.metaDescription, mainEntityId: `${url}#faq`, dateModified: modified, speakable: aeoSpeakable(aeo, { answerWords: wordCount(g.answer) }) }),
            article(lang, { ...g, updated: modified }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: guideAllowsAeoHowTo(slug, !!g.steps?.length) }),
            howTo(lang, g),
            faqPage(g.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.guides.title, url: siteUrl(lang, "/guides") },
              { name: g.title, url },
            ]),
          ),
        }}
      />
      <GuideView lang={lang} guide={g} />
    </>
  );
}
