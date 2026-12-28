// The answer-engine blocks of the public pages: a one-sentence definition, short question-and-answer sections, a table, a how-to
// and the list of answer pages a page links to. Plain server components; every block states one direct answer first.

import Link from "next/link";

import { ANSWER_LINKS } from "@/lib/site/feature-guides";
import { answerFor } from "@/lib/site/content";
import { AEO_UI } from "@/lib/site/aeo-ui";
import type { AeoDefinition, AeoHowTo, AeoPageCopy, AeoTable, AnswerBlock } from "@/lib/site/aeo-types";
import { hasPage } from "@/lib/site/coverage";
import { isSiteLang, sitePath, type PublicLang, type SitePath } from "@/lib/site/langs";

/** "<dfn>Term</dfn> is …": the term is wrapped where the text names it, never repeated. */
export function Definition({ def }: { def: AeoDefinition }) {
  const at = def.text.indexOf(def.term);
  return (
    <p className="site-definition" id="definition">
      {at < 0 ? (
        def.text
      ) : (
        <>
          {def.text.slice(0, at)}
          <dfn>{def.term}</dfn>
          {def.text.slice(at + def.term.length)}
        </>
      )}
    </p>
  );
}

/** A real HTML table: a caption, column headers and a header cell for each row. */
export function DataTable({ table }: { table: AeoTable }) {
  return (
    <div className="site-table-wrap">
      <table className="site-table">
        <caption>{table.caption}</caption>
        <thead>
          <tr>
            {table.columns.map((c, i) => (
              <th key={`${i}-${c}`} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={`${i}-${r.head}`}>
              <th scope="row">{r.head}</th>
              {r.cells.map((v, j) => (
                <td key={`${j}-${v}`}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Block({ lang, block }: { lang: PublicLang; block: AnswerBlock }) {
  const items = block.list?.items ?? [];
  return (
    <section className="site-aeo" aria-labelledby={block.id}>
      <h2 id={block.id}>{block.q}</h2>
      <p className={`site-aeo-answer${block.speakable ? " site-aeo-speak" : ""}`}>{block.a}</p>
      {block.list &&
        (block.list.ordered ? (
          <ol className="site-ol">
            {items.map((x, i) => (
              <li key={`${i}-${x}`}>{x}</li>
            ))}
          </ol>
        ) : (
          <ul>
            {items.map((x, i) => (
              <li key={`${i}-${x}`}>{x}</li>
            ))}
          </ul>
        ))}
      {block.table && <DataTable table={block.table} />}
      {block.link && hasPage(lang, block.link.path as SitePath) && (
        <p className="site-more">
          <Link href={sitePath(lang, block.link.path as SitePath)}>{block.link.label} →</Link>
        </p>
      )}
    </section>
  );
}

/** The question-and-answer sections of a page: each is an H2 question with its anchor and a direct answer under it. */
export function AnswerBlocks({ lang, blocks }: { lang: PublicLang; blocks: AnswerBlock[] }) {
  return (
    <>
      {blocks.map((b) => (
        <Block key={b.id} lang={lang} block={b} />
      ))}
    </>
  );
}

export function AeoHowToList({ howTo }: { howTo: AeoHowTo }) {
  return (
    <section aria-labelledby="howto">
      <h2 id="howto">{howTo.name}</h2>
      {howTo.description && <p>{howTo.description}</p>}
      <ol className="site-ol">
        {howTo.steps.map((s, i) => (
          <li key={`${i}-${s.name}`}>
            <strong>{s.name}</strong> {s.text}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The definition, the answer blocks and the how-to of a page, in that order. `howTo={false}` leaves the how-to out (the page has its own). */
export function AeoSection({ lang, aeo, howTo = true, definition = true }: { lang: PublicLang; aeo: AeoPageCopy; howTo?: boolean; definition?: boolean }) {
  return (
    <>
      {definition && aeo.definition && <Definition def={aeo.definition} />}
      <AnswerBlocks lang={lang} blocks={aeo.blocks} />
      {howTo && aeo.howTo && <AeoHowToList howTo={aeo.howTo} />}
    </>
  );
}

/** The short answer pages that a page of the given key links to (feature-guides.ts ANSWER_LINKS), as a heading and a list. */
export function RelatedAnswers({ lang, pageKey, plain }: { lang: PublicLang; pageKey: string; plain?: boolean }) {
  // Answer pages exist only in the full languages.
  const items = isSiteLang(lang)
    ? (ANSWER_LINKS[pageKey] ?? []).flatMap((slug) => {
        const a = answerFor(lang, slug);
        return a && hasPage(lang, `/answers/${slug}`) ? [{ slug, h1: a.h1 }] : [];
      })
    : [];
  if (items.length === 0) return null;
  if (plain)
    return (
      <p className="site-more">
        {items.map((x) => (
          <Link key={x.slug} href={sitePath(lang, `/answers/${x.slug}`)}>
            {x.h1} →{" "}
          </Link>
        ))}
      </p>
    );
  return (
    <section>
      <h2>{AEO_UI[lang].relatedAnswers}</h2>
      <ul>
        {items.map((x) => (
          <li key={x.slug}>
            <Link href={sitePath(lang, `/answers/${x.slug}`)}>{x.h1}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
