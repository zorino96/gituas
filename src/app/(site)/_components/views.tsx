// The public pages' bodies. Plain server components: headings in order, answer-first text, links between pages,
// and the same facts in the visible text that the structured data states.

import Link from "next/link";

import { aeoFor, aeoUpdated, guideAllowsAeoHowTo, latestDate } from "@/lib/site/aeo";
import { CLAUDE_DIRECTORY_URL } from "@/lib/mcp/public-info";
import { CHROME } from "@/lib/site/chrome";
import { CONTENT_UPDATED, featureFor, guidesFor, mcpHubFor, mcpUiFor } from "@/lib/site/content";
import { FEATURE_GUIDE, FEATURE_PAGE, GUIDE_FEATURES } from "@/lib/site/feature-guides";
import { sitePath, type SiteLang } from "@/lib/site/langs";
import { numberIn, usdIn, type PricingFacts } from "@/lib/site/pricing";
import type { Guide, Landing, Qa } from "@/lib/site/types";
import { ku as kuDigits } from "@/lib/site/digits";
import { AeoSection, Definition, RelatedAnswers } from "./aeo-views";
import { DemoSlot, TestimonialCards, TrustBar } from "./proof-views";

/** "14 October 2026" in the page's language, for an ISO date. */
export const dateLabel = (lang: SiteLang, iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(lang === "en" ? "en-GB" : lang === "ku" ? "ckb-IQ" : "ar-IQ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** The date the prices and limits on the page were last checked. */
const checkedDate = (lang: SiteLang) => dateLabel(lang, CONTENT_UPDATED);

export function Faq({ title, items }: { title: string; items: Qa[] }) {
  return (
    <section className="site-section" aria-labelledby="faq">
      <h2 id="faq">{title}</h2>
      <div className="site-faq">
        {items.map((f, i) => (
          <div key={f.q} className="site-qa">
            <h3 id={`faq-${i + 1}`}>{f.q}</h3>
            <p>{f.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** A price on a card: US dollars only. */
function Price({ lang, usd }: { lang: SiteLang; usd: number }) {
  return <strong>{usdIn(lang, usd)}</strong>;
}

export function PlanCards({ lang, facts, compact }: { lang: SiteLang; facts: PricingFacts; compact?: boolean }) {
  const c = CHROME[lang].pricing;
  return (
    <div className={`site-plans${compact ? " compact" : ""}`}>
      {facts.plans.map((p) => (
        <article key={p.plan} className="site-plan" data-plan={p.plan}>
          <h3>{c.plans[p.plan].name}</h3>
          <p className="site-plan-price">
            {p.price === 0 ? <strong>{c.free}</strong> : <Price lang={lang} usd={p.price} />}
          </p>
          <p className="site-plan-per">{p.price === 0 ? c.rows.trial(numberIn(lang, p.trialOrders), numberIn(lang, p.trialReplies)) : c.perMonth}</p>
          <p className="site-plan-blurb">{c.plans[p.plan].blurb(p)}</p>
        </article>
      ))}
    </div>
  );
}

export function LandingView({ lang, landing, facts }: { lang: SiteLang; landing: Landing; facts: PricingFacts }) {
  const c = CHROME[lang];
  const aeo = aeoFor(lang, "home");
  // Landing-only block (plain words); /mcp and /connect-ai keep the technical text.
  const mcpBlock = (landing as Landing & { mcpBlock?: { title: string; body: string } }).mcpBlock;
  const trust = (landing as Landing & { trust?: { text: string; link: string } }).trust;
  return (
    <>
      <section className="site-hero">
        <div className="site-wrap">
          <h1>{landing.h1}</h1>
          <p className="site-lead">{landing.lead}</p>
          {aeo.definition ? <Definition def={aeo.definition} /> : <p className="site-definition" id="definition">{landing.definition}</p>}
          <div className="site-cta">
            <Link href="/signup?next=/app" className="site-btn big" prefetch={false}>
              {c.cta.start}
            </Link>
            <Link href={sitePath(lang, "/pricing")} className="site-btn quiet big">
              {c.nav.pricing}
            </Link>
          </div>
        </div>
      </section>

      <DemoSlot lang={lang} />
      <TrustBar lang={lang} />

      {aeo.blocks.length > 0 && (
        <div className="site-section site-wrap">
          <AeoSection lang={lang} aeo={aeo} definition={false} howTo={false} />
        </div>
      )}

      <section className="site-section site-wrap" aria-labelledby="how">
        <h2 id="how">{c.sections.how}</h2>
        <ol className="site-steps">
          {landing.steps.map((s, i) => (
            <li key={s.title}>
              <span className="site-step-n" aria-hidden="true">
                {lang === "en" ? i + 1 : kuDigits(String(i + 1))}
              </span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <RelatedAnswers lang={lang} pageKey="home" plain />
      </section>

      <section className="site-section site-wrap" id="features" aria-labelledby="features-h">
        <h2 id="features-h">{c.sections.features}</h2>
        <div className="site-features">
          {landing.features.map((f, i) => {
            const slug = FEATURE_GUIDE[i];
            const page = FEATURE_PAGE[i];
            return (
              <article key={f.title} className="site-feature">
                <h3>{f.title}</h3>
                <p>{f.body}</p>
                {(page || slug) && (
                  <p className="site-feature-link">
                    {page && (
                      <>
                        <Link href={sitePath(lang, `/features/${page}`)} className="site-link">
                          {f.title} →
                        </Link>{" "}
                      </>
                    )}
                    {slug && (
                      <Link href={sitePath(lang, `/guides/${slug}`)} className="site-link">
                        {c.sections.read} →
                      </Link>
                    )}
                  </p>
                )}
              </article>
            );
          })}
        </div>
        {trust && (
          <p className="site-more">
            {trust.text}{" "}
            <Link href={sitePath(lang, "/guides/ai-replies-without-inventing-prices")} className="site-link">
              {trust.link} →
            </Link>
          </p>
        )}
      </section>

      <section className="site-section site-wrap" aria-labelledby="mcp-h">
        <h2 id="mcp-h">{mcpBlock?.title ?? mcpHubFor(lang).title}</h2>
        <p className="site-prose-lead">{mcpBlock?.body ?? mcpHubFor(lang).answer}</p>
        <p className="site-more">
          <Link href={sitePath(lang, "/mcp")}>{c.nav.mcp} →</Link> <Link href={sitePath(lang, "/connect-ai")}>{c.footer.connectAi} →</Link> <Link href={sitePath(lang, "/facts")}>{c.nav.facts} →</Link>
        </p>
        <p className="site-more">
          <a href={CLAUDE_DIRECTORY_URL} target="_blank" rel="noopener" className="site-directory-chip" data-claude-directory="">
            {c.connectAi.directory.label} <span aria-hidden="true">↗</span>
          </a>
        </p>
      </section>

      <section className="site-section site-wrap" aria-labelledby="audience">
        <h2 id="audience">{c.sections.audience}</h2>
        <div className="site-features two">
          {landing.audience.map((a) => (
            <article key={a.title} className="site-feature">
              <h3>{a.title}</h3>
              <p>{a.body}</p>
            </article>
          ))}
        </div>
      </section>

      <TestimonialCards lang={lang} />

      <section className="site-section site-wrap" aria-labelledby="market">
        <h2 id="market">{landing.market.title}</h2>
        <div className="site-prose">
          {landing.market.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
        <p className="site-more">
          <Link href={sitePath(lang, "/guides")}>{c.nav.guides} →</Link>
        </p>
      </section>

      <section className="site-section site-wrap" aria-labelledby="outside">
        <h2 id="outside">{landing.outside.title}</h2>
        <div className="site-prose">
          {landing.outside.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
        <ol className="site-steps">
          {landing.outside.steps.map((s, i) => (
            <li key={s.title}>
              <span className="site-step-n" aria-hidden="true">
                {lang === "en" ? i + 1 : kuDigits(String(i + 1))}
              </span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <p className="site-more">
          <Link href={sitePath(lang, "/mcp")}>{c.nav.mcp} →</Link> <Link href={sitePath(lang, "/connect-ai")}>{c.footer.connectAi} →</Link>
        </p>
      </section>

      <section className="site-section site-wrap" aria-labelledby="pricing">
        <h2 id="pricing">{landing.pricing.title}</h2>
        <p className="site-prose-lead">{landing.pricing.intro}</p>
        <PlanCards lang={lang} facts={facts} compact />
        <p className="site-note">{landing.pricing.note}</p>
        <p className="site-note">{c.pricing.checked(checkedDate(lang))}</p>
        <p className="site-more">
          <Link href={sitePath(lang, "/pricing")}>{c.sections.more} →</Link>
        </p>
      </section>

      <div className="site-wrap">
        <Faq title={c.sections.faq} items={landing.faq} />
      </div>

      <section className="site-closing">
        <div className="site-wrap">
          <h2>{landing.closing.title}</h2>
          <p>{landing.closing.body}</p>
          <Link href="/signup?next=/app" className="site-btn big" prefetch={false}>
            {c.cta.startFree}
          </Link>
        </div>
      </section>
    </>
  );
}

export function GuidesIndexView({ lang }: { lang: SiteLang }) {
  const c = CHROME[lang];
  const guides = guidesFor(lang);
  return (
    <section className="site-section site-wrap">
      <h1>{c.guides.title}</h1>
      <p className="site-lead">{c.guides.intro}</p>
      <div className="site-guides">
        {guides.map((g) => (
          <article key={g.slug} className="site-guide-card">
            <h2>
              <Link href={sitePath(lang, `/guides/${g.slug}`)}>{g.title}</Link>
            </h2>
            <p>{g.metaDescription}</p>
            <Link href={sitePath(lang, `/guides/${g.slug}`)} className="site-link">
              {c.guides.read} →
            </Link>
          </article>
        ))}
      </div>
    </section>
  );
}

export function GuideView({ lang, guide }: { lang: SiteLang; guide: Guide }) {
  const c = CHROME[lang];
  const related = guidesFor(lang).filter((g) => guide.related.includes(g.slug));
  const aeo = aeoFor(lang, `guides/${guide.slug}`);
  const updated = latestDate(guide.updated ?? CONTENT_UPDATED, aeoUpdated(`guides/${guide.slug}`));
  const date = dateLabel(lang, updated);
  return (
    <article className="site-section site-wrap site-article">
      <nav className="site-crumbs" aria-label="Breadcrumb">
        <Link href={sitePath(lang)}>{c.home}</Link> <span aria-hidden="true">/</span> <Link href={sitePath(lang, "/guides")}>{c.guides.title}</Link>
      </nav>
      <h1>{guide.title}</h1>
      <p className="site-updated">
        {c.guides.updated}: <time dateTime={updated}>{date}</time>
      </p>
      <p className="site-answer">{guide.answer}</p>
      <AeoSection lang={lang} aeo={aeo} howTo={guideAllowsAeoHowTo(guide.slug, !!guide.steps?.length)} />

      <aside className="site-keyfacts" aria-label={c.guides.keyFacts}>
        <h2>{c.guides.keyFacts}</h2>
        <ul>
          {guide.keyPoints.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      </aside>

      {guide.sections.map((s) => (
        <section key={s.h2}>
          <h2>{s.h2}</h2>
          {s.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {s.bullets && s.bullets.length > 0 && (
            <ul>
              {s.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {guide.steps && guide.steps.length > 0 && (
        <section>
          <h2>{c.guides.steps}</h2>
          <ol className="site-ol">
            {guide.steps.map((s) => (
              <li key={s.name}>
                <strong>{s.name}</strong> {s.text}
              </li>
            ))}
          </ol>
        </section>
      )}

      <Faq title={c.guides.faq} items={guide.faq} />

      {related.length > 0 && (
        <section>
          <h2>{c.guides.related}</h2>
          <ul>
            {related.map((g) => (
              <li key={g.slug}>
                <Link href={sitePath(lang, `/guides/${g.slug}`)}>{g.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>{mcpUiFor(lang).moreTitle}</h2>
        <ul>
          {(GUIDE_FEATURES[guide.slug] ?? []).map((slug) => (
            <li key={slug}>
              <Link href={sitePath(lang, `/features/${slug}`)}>{featureFor(lang, slug)?.h1}</Link>
            </li>
          ))}
          <li>
            <Link href={sitePath(lang, "/mcp")}>{mcpHubFor(lang).title}</Link>
          </li>
          <li>
            <Link href={sitePath(lang, "/connect-ai")}>{c.footer.connectAi}</Link>
          </li>
        </ul>
      </section>

      <div className="site-article-cta">
        <Link href="/signup?next=/app" className="site-btn big" prefetch={false}>
          {c.cta.startFree}
        </Link>
      </div>
    </article>
  );
}

export function PricingView({ lang, facts }: { lang: SiteLang; facts: PricingFacts }) {
  const c = CHROME[lang].pricing;
  const r = c.rows;
  const plans = facts.plans;
  const money = (n: number) => c.money(facts, n);
  const rows: { label: string; cells: string[] }[] = [
    { label: r.price, cells: plans.map((p) => (p.price === 0 ? c.free : money(p.price))) },
    { label: r.ai, cells: plans.map((p) => (p.price === 0 ? r.trial(numberIn(lang, p.trialOrders), numberIn(lang, p.trialReplies)) : r.perMonthCredit(c.credit(p.units)))) },
    { label: r.model, cells: plans.map((p, i) => r.models(p, i === 0 ? null : c.plans[plans[i - 1].plan].name)) },
    { label: r.accounts, cells: plans.map((p) => numberIn(lang, p.accounts)) },
    { label: r.mcp, cells: plans.map((p) => (p.mcpUnlimited ? r.mcpUnlimited : r.mcpFree(facts.mcp[0]))) },
  ];
  return (
    <>
      <section className="site-section site-wrap">
        <h1>{c.title}</h1>
        <p className="site-lead">{c.intro(facts)}</p>
        <AeoSection lang={lang} aeo={aeoFor(lang, "pricing")} />
        <h2 className="site-visually-hidden">{CHROME[lang].sections.plans}</h2>
        <PlanCards lang={lang} facts={facts} />
        <p className="site-note">{c.checked(checkedDate(lang))}</p>
        <h2 id="compare-plans">{c.compare}</h2>
        <div className="site-table-wrap">
          <table className="site-table" aria-labelledby="compare-plans">
            <thead>
              <tr>
                <th scope="col" />
                {plans.map((p) => (
                  <th key={p.plan} scope="col">
                    {c.plans[p.plan].name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {r.cells.map((v, i) => (
                    <td key={`${r.label}-${plans[i].plan}`}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h2>{c.mcp.title}</h2>
        <p className="site-prose-lead">{c.mcp.intro(facts)}</p>
        <div className="site-plans">
          {facts.mcp.map((m) => (
            <article key={m.plan} className="site-plan" data-plan={`MCP_${m.plan}`}>
              <h3>{c.mcp.plans[m.plan].name}</h3>
              <p className="site-plan-price">
                {m.price === 0 ? <strong>{c.free}</strong> : <Price lang={lang} usd={m.price} />}
              </p>
              {m.price > 0 ? <p className="site-plan-per">{c.perMonth}</p> : null}
              <p className="site-plan-blurb">{c.mcp.plans[m.plan].blurb(m)}</p>
            </article>
          ))}
        </div>
        <h2>{c.topup.title}</h2>
        <p className="site-prose-lead">{c.topup.intro(facts)}</p>
        <div className="site-plans">
          {facts.topups.map((t) => (
            <article key={t.code} className="site-plan" data-plan={t.code}>
              <p className="site-plan-price">
                <Price lang={lang} usd={t.usd} />
              </p>
              <p className="site-plan-blurb">{c.topup.pack(c.credit(t.units))}</p>
            </article>
          ))}
        </div>
        <ul className="site-notes">
          {c.notes(facts).map((n2) => (
            <li key={n2}>{n2}</li>
          ))}
        </ul>
        <h2>{c.payTitle}</h2>
        <p className="site-prose-lead">{c.payBody}</p>
      </section>
      <div className="site-wrap">
        <Faq title={CHROME[lang].sections.faq} items={c.faq(facts)} />
      </div>
      <section className="site-closing">
        <div className="site-wrap">
          <Link href="/signup?next=/app" className="site-btn big" prefetch={false}>
            {CHROME[lang].cta.startFree}
          </Link>
        </div>
      </section>
    </>
  );
}
