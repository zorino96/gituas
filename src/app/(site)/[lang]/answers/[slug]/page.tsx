import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { toolCount } from "@/lib/mcp/catalog";
import { CHROME } from "@/lib/site/chrome";
import { answerFor, answerSlugs } from "@/lib/site/content";
import { isSiteLang, siteUrl, SITE_LANGS } from "@/lib/site/langs";
import { aeoSpeakable, breadcrumbs, definedTerm, faqPage, howToFrom, pageGraph, pageMetadata, webPage, wordCount } from "@/lib/site/seo";
import { AnswerPageView } from "../../../_components/answer-view";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => SITE_LANGS.flatMap((lang) => answerSlugs().map((slug) => ({ lang, slug })));

export async function generateMetadata({ params }: { params: Promise<{ lang: string; slug: string }> }): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) return {};
  const a = answerFor(lang, slug, toolCount());
  if (!a) return {};
  return pageMetadata({ lang, path: `/answers/${slug}`, title: a.metaTitle, description: a.metaDescription });
}

export default async function AnswerPageRoute({ params }: { params: Promise<{ lang: string; slug: string }> }) {
  const { lang, slug } = await params;
  if (!isSiteLang(lang)) notFound();
  const tools = toolCount();
  const a = answerFor(lang, slug, tools);
  if (!a) notFound();
  const c = CHROME[lang];
  const url = siteUrl(lang, `/answers/${slug}`);
  // The page's own answer is always visible (.site-answer, read aloud when it is short enough), and so are its definition and its speakable blocks.
  const speak = aeoSpeakable({ definition: a.definition, blocks: a.blocks }, { answerWords: wordCount(a.answer) });
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: `/answers/${slug}`, name: a.h1, description: a.metaDescription, mainEntityId: `${url}#faq`, dateModified: a.updated, speakable: speak }),
            a.definition ? definedTerm({ lang, url, def: a.definition }) : null,
            a.howTo ? howToFrom({ id: `${url}#howto`, lang, ...a.howTo }) : null,
            faqPage(a.faq, `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: a.h1, url },
            ]),
          ),
        }}
      />
      <AnswerPageView lang={lang} slug={slug} tools={tools} />
    </>
  );
}
