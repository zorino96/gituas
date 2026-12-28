import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, siteUrl } from "@/lib/site/langs";
import { breadcrumbs, aeoNodes, aeoSpeakable, pageGraph, pageMetadata, webPage } from "@/lib/site/seo";
import { AeoSection } from "../../_components/aeo-views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("/about").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/about")) return {};
  const c = CHROME[lang].about;
  return pageMetadata({ lang, path: "/about", title: c.metaTitle, description: c.metaDescription });
}

export default async function AboutPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/about")) notFound();
  const c = CHROME[lang];
  const aeo = aeoFor(lang, "about");
  const url = siteUrl(lang, "/about");
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            webPage({ lang, path: "/about", type: "AboutPage", name: c.about.title, description: c.about.metaDescription, dateModified: modifiedFor("/about", "about"), speakable: aeoSpeakable(aeo) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.about.title, url: siteUrl(lang, "/about") },
            ]),
          ),
        }}
      />
      <section className="site-section site-wrap site-article">
        <h1>{c.about.title}</h1>
        {c.about.paragraphs.map((p) => (
          <p key={p}>{p}</p>
        ))}
        <AeoSection lang={lang} aeo={aeo} howTo={false} />
        <h2>{c.about.contactTitle}</h2>
        <p>{c.about.contact}</p>
      </section>
    </>
  );
}
