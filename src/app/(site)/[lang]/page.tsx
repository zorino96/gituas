import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { landingFor } from "@/lib/site/content";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, siteUrl } from "@/lib/site/langs";
import { pricingFacts } from "@/lib/site/pricing";
import { aeoNodes, aeoSpeakable, faqPage, howToFrom, pageGraph, pageMetadata, softwareApplication, webPage } from "@/lib/site/seo";
import { LandingView } from "../_components/views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "")) return {};
  const l = landingFor(lang);
  return pageMetadata({ lang, path: "", title: l.metaTitle, description: l.metaDescription });
}

export default async function SiteHome({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "")) notFound();
  const landing = landingFor(lang);
  const facts = pricingFacts();
  const url = siteUrl(lang);
  const aeo = aeoFor(lang, "home");
  // The home page shows the definition (the aeo one, or the landing copy's) and its "How it works" steps: both are stated in the structured data.
  const speak = [...new Set([".site-definition", ...aeoSpeakable(aeo)])];
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            softwareApplication(lang, landing, facts),
            webPage({ lang, path: "", name: landing.metaTitle, description: landing.metaDescription, mainEntityId: `${url}#faq`, breadcrumbId: false, dateModified: modifiedFor("", "home"), speakable: speak }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: false }),
            howToFrom({ id: `${url}#howto`, name: aeo.howTo?.name ?? CHROME[lang].sections.how, description: aeo.howTo?.description, steps: landing.steps.map((s) => ({ name: s.title, text: s.body })), lang }),
            faqPage([...landing.mcpFaq, ...landing.faq], `${url}#faq`),
          ),
        }}
      />
      <LandingView lang={lang} landing={landing} facts={facts} />
    </>
  );
}
