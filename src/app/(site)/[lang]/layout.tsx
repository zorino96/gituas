import { notFound } from "next/navigation";

import { LIVE_LANGS } from "@/lib/site/coverage";
import { isPublicLang } from "@/lib/site/langs";
import { LangSuggest } from "../_components/lang-suggest";
import { SiteFrame } from "../_components/site-frame";

export const dynamicParams = false;
export function generateStaticParams() {
  // Every language with a page. Each page's own params name the languages it exists in, and those win over these.
  return LIVE_LANGS.map((lang) => ({ lang }));
}

export default async function SiteLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isPublicLang(lang) || !LIVE_LANGS.includes(lang)) notFound();
  return (
    <>
      <SiteFrame lang={lang}>{children}</SiteFrame>
      <LangSuggest lang={lang} />
    </>
  );
}
