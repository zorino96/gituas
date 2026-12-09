// The body of an /answers/<slug> page: the question as the H1, one direct answer, the answer blocks, an optional how-to,
// the FAQ and links on to the guides, features and MCP pages it is related to.

import Link from "next/link";

import { AEO_UI } from "@/lib/site/aeo-ui";
import { CHROME } from "@/lib/site/chrome";
import { answerFor, featureFor, guidesFor, mcpPlatformFor } from "@/lib/site/content";
import { sitePath, type SiteLang } from "@/lib/site/langs";
import { AeoHowToList, AnswerBlocks, Definition } from "./aeo-views";
import { Crumbs } from "./mcp-views";
import { dateLabel, Faq } from "./views";

export function AnswerPageView({ lang, slug, tools }: { lang: SiteLang; slug: string; tools: number }) {
  const c = CHROME[lang];
  const ui = AEO_UI[lang];
  const a = answerFor(lang, slug, tools)!;
  const guides = guidesFor(lang).filter((g) => a.related.guides.includes(g.slug));
  const hasRelated = guides.length > 0 || a.related.features.length > 0 || a.related.mcp.length > 0;
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ name: a.h1 }]} />
      <h1>{a.h1}</h1>
      <p className="site-updated">
        {c.guides.updated}: <time dateTime={a.updated}>{dateLabel(lang, a.updated)}</time>
      </p>
      <p className="site-answer">{a.answer}</p>
      {a.definition && <Definition def={a.definition} />}
      <AnswerBlocks lang={lang} blocks={a.blocks} />
      {a.howTo && <AeoHowToList howTo={a.howTo} />}
      <Faq title={c.guides.faq} items={a.faq} />
      {hasRelated && (
        <section>
          <h2>{ui.relatedTitle}</h2>
          <ul>
            {guides.map((g) => (
              <li key={g.slug}>
                <Link href={sitePath(lang, `/guides/${g.slug}`)}>{g.title}</Link>
              </li>
            ))}
            {a.related.features.map((s) => (
              <li key={s}>
                <Link href={sitePath(lang, `/features/${s}`)}>{featureFor(lang, s)?.h1}</Link>
              </li>
            ))}
            {a.related.mcp.map((p) => (
              <li key={p}>
                <Link href={sitePath(lang, `/mcp/${p}`)}>{mcpPlatformFor(lang, p).h1}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="site-article-cta">
        <Link href="/signup?next=/app" className="site-btn big" prefetch={false}>
          {c.cta.startFree}
        </Link>
      </div>
    </article>
  );
}
