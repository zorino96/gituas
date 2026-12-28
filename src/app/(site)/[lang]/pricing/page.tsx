import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { aeoFor, modifiedFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { landingFor } from "@/lib/site/content";
import { hasPage, pageLangs } from "@/lib/site/coverage";
import { isPublicLang, siteUrl, sitePath } from "@/lib/site/langs";
import { pricingFacts } from "@/lib/site/pricing";
import { aeoNodes, aeoSpeakable, breadcrumbs, faqPage, pageGraph, pageMetadata, softwareApplication, webPage } from "@/lib/site/seo";
import { PricingView } from "../../_components/views";

export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => pageLangs("/pricing").map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/pricing")) return {};
  const c = CHROME[lang].pricing;
  return pageMetadata({ lang, path: "/pricing", title: c.metaTitle, description: c.metaDescription(pricingFacts()) });
}

export default async function PricingPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !hasPage(lang, "/pricing")) notFound();
  const c = CHROME[lang];
  const facts = pricingFacts();
  const url = siteUrl(lang, "/pricing");
  const aeo = aeoFor(lang, "pricing");
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageGraph(
            softwareApplication(lang, landingFor(lang), facts),
            webPage({ lang, path: "/pricing", name: c.pricing.metaTitle, description: c.pricing.metaDescription(facts), mainEntityId: `${url}#faq`, dateModified: modifiedFor("/pricing", "pricing"), speakable: aeoSpeakable(aeo) }),
            ...aeoNodes({ lang, url, aeo, allowHowTo: true }),
            faqPage(c.pricing.faq(facts), `${url}#faq`),
            breadcrumbs([
              { name: c.home, url: siteUrl(lang) },
              { name: c.nav.pricing, url },
            ]),
          ),
        }}
      />
      <PricingView lang={lang} facts={facts} />
    </>
  );
}
