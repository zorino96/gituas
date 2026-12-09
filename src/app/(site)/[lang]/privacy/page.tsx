import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BodyAr from "@/app/(legal)/i18n/privacy.ar";
import BodyKu from "@/app/(legal)/i18n/privacy.ku";
import { isLegalLang, LEGAL_LANGS, legalGraph, legalMetadata } from "@/lib/site/legal-i18n";

// Kurdish and Arabic only: the English original stays at /privacy (registered with the platforms) and is binding.
export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => LEGAL_LANGS.map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isLegalLang(lang)) return {};
  return legalMetadata(lang, "privacy");
}

export default async function PrivacyPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLegalLang(lang)) notFound();
  const Body = lang === "ku" ? BodyKu : BodyAr;
  return (
    <section className="site-section site-wrap site-article">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: legalGraph(lang, "privacy") }} />
      <Body />
    </section>
  );
}
