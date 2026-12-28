import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CHROME } from "@/lib/site/chrome";
import { guidesFor } from "@/lib/site/content";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, siteUrl, sitePath } from "@/lib/site/langs";
import { breadcrumbs, pageGraph, pageMetadata, webPage } from "@/lib/site/seo";
import { GuidesIndexView } from "../../_components/views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("/guides").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/guides")) return {};
  const c = CHROME[lang];
  return pageMetadata({ lang, path: "/guides", title: c.guides.metaTitle, description: c.guides.intro });
}

export default async function GuidesPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/guides")) notFound();
  const c = CHROME[lang];
  const url = siteUrl(lang, "/guides");
  const list = guidesFor(lang).filter((g) => hasPage(lang, `/guides/${g.slug}`)).map((g, i) => ({ "@type": "ListItem", position: i + 1, url: siteUrl(lang, `/guides/${g.slug}`), name: g.title }));
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: "/guides", type: "CollectionPage", name: c.guides.title, description: c.guides.intro, mainEntityId: `${url}#itemlist` }),
            { "@type": "ItemList", "@id": `${url}#itemlist`, itemListElement: list },
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.guides.title, url },
            ]),
          ),
        }}
      />
      <GuidesIndexView lang={lang} />
    </>
  );
}
