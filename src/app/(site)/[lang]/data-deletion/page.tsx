import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BodyAr from "@/app/(legal)/i18n/data-deletion.ar";
import BodyKu from "@/app/(legal)/i18n/data-deletion.ku";
import { isLegalLang, LEGAL_LANGS, legalGraph, legalMetadata } from "@/lib/site/legal-i18n";

// Kurdish and Arabic only: the English original stays at /data-deletion (registered with the platforms) and is binding.
export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = () => LEGAL_LANGS.map((lang) => ({ lang }));

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isLegalLang(lang)) return {};
  return legalMetadata(lang, "data-deletion");
}

export default async function DataDeletionPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLegalLang(lang)) notFound();
  const Body = lang === "ku" ? BodyKu : BodyAr;
  return (
    <section className="site-section site-wrap site-article">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: legalGraph(lang, "data-deletion") }} />
      <Body />
    </section>
  );
}
