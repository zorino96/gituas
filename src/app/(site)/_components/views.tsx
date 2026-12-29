// The public pages' bodies. Plain server components: headings in order, answer-first text, links between pages,
// and the same facts in the visible text that the structured data states.

import Link from "next/link";

import { aeoFor, aeoUpdated, guideAllowsAeoHowTo, latestDate } from "@/lib/site/aeo";
import { CLAUDE_DIRECTORY_URL } from "@/lib/mcp/public-info";
import { CHROME } from "@/lib/site/chrome";
import { CONTENT_UPDATED, featureFor, guidesFor, landingFor, mcpHubFor, mcpUiFor } from "@/lib/site/content";
import { hasPage } from "@/lib/site/coverage";
import { FEATURE_GUIDE, FEATURE_PAGE, GUIDE_FEATURES } from "@/lib/site/feature-guides";
import { heroExample } from "@/lib/site/hero-example";
import { isSiteLang, sitePath, type PublicLang } from "@/lib/site/langs";
import { numberIn, usdIn, type PricingFacts } from "@/lib/site/pricing";
import type { Guide, Landing, Qa } from "@/lib/site/types";
import { ku as kuDigits } from "@/lib/site/digits";
import { AeoSection, Definition, RelatedAnswers } from "./aeo-views";
import { HeroChat } from "./hero-chat";
import { PageLink, signupHref } from "./page-link";
import { DemoSlot, TestimonialCards, TrustBar } from "./proof-views";

const DATE_LOCALE: Record<PublicLang, string> = { en: "en-GB", ku: "ckb-IQ", ar: "ar-IQ", es: "es-419", pt: "pt-BR" };

/** "14 October 2026" in the page's language, for an ISO date. */
export const dateLabel = (lang: PublicLang, iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(DATE_LOCALE[lang], {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** The date the prices and limits on the page were last checked. */
const checkedDate = (lang: PublicLang) => dateLabel(lang, CONTENT_UPDATED);

/** A step's number: Arabic-Indic digits only where the page is written in that script. */
const stepDigit = (lang: PublicLang, n: number) => (lang === "ku" || lang === "ar" ? kuDigits(String(n)) : n);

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
function Price({ lang, usd }: { lang: PublicLang; usd: number }) {
  return <strong>{usdIn(lang, usd)}</strong>;
}

export function PlanCards({ lang, facts, compact }: { lang: PublicLang; facts: PricingFacts; compact?: boolean }) {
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

/** Free and MCP Unlimited, for the home page and the pricing page. `lines` adds what each plan gives the standing rules. */
function McpPlanCards({ lang, facts, lines }: { lang: PublicLang; facts: PricingFacts; lines: { FREE: string; UNLIMITED: string } }) {
  const c = CHROME[lang].pricing;
  return (
    <div className="site-plans mcp">
      {facts.mcp.map((m) => (
        <article key={m.plan} className="site-plan" data-plan={`MCP_${m.plan}`}>
          <h3>{c.mcp.plans[m.plan].name}</h3>
          <p className="site-plan-price">
            {m.price === 0 ? <strong>{c.free}</strong> : <Price lang={lang} usd={m.price} />}
          </p>
          {m.price > 0 ? <p className="site-plan-per">{c.perMonth}</p> : null}
          <p className="site-plan-blurb">{c.mcp.plans[m.plan].blurb(m)}</p>
          <p className="site-plan-blurb">{lines[m.plan]}</p>
        </article>
      ))}
    </div>
  );
}

/** The home page: the MCP first (what to say, standing rules, platforms, its two plans), then the app's own features under "Also in Gituas". */
export function LandingView({ lang, landing, facts }: { lang: PublicLang; landing: Landing; facts: PricingFacts }) {
  const c = CHROME[lang];
  const aeo = aeoFor(lang, "home");
  const rulesLines = { FREE: landing.plans.rulesFree, UNLIMITED: landing.plans.rulesUnlimited };
  const example = heroExample(lang);
  return (
    <>
      {/* The first screen: one headline, one short line, the button and a picture. Everything longer comes after it. */}
      <section className="site-hero">
        <div className="site-wrap site-hero-grid">
          <div className="site-hero-copy">
            <h1>{landing.h1}</h1>
            <p className="site-lead">{landing.lead}</p>
            <div className="site-cta">
              <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
                {landing.buttons.start}
              </Link>
              <PageLink lang={lang} path="/mcp" className="site-btn quiet big">
                {landing.buttons.mcp}
              </PageLink>
            </div>
          </div>
          <HeroChat lang={lang} />
          <div className="site-hero-foot">
            <p className="site-more">
              <a href={CLAUDE_DIRECTORY_URL} target="_blank" rel="noopener" className="site-directory-chip" data-claude-directory="">
                {c.connectAi.directory.label} <span aria-hidden="true">↗</span>
              </a>
            </p>
            {c.appNote && <p className="site-note">{c.appNote}</p>}
          </div>
        </div>
      </section>

      <div className="site-wrap site-define">
        {aeo.definition ? <Definition def={aeo.definition} /> : <p className="site-definition" id="definition">{landing.definition}</p>}
      </div>

      <DemoSlot lang={lang} />
      <TrustBar lang={lang} />

      <section className="site-section site-wrap" aria-labelledby="how">
        <h2 id="how">{c.sections.how}</h2>
        <ol className="site-steps">
          {landing.steps.map((s, i) => (
            <li key={s.title}>
              <span className="site-step-n" aria-hidden="true">
                {stepDigit(lang, i + 1)}
              </span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <p className="site-more">
          <PageLink lang={lang} path="/mcp">{c.nav.mcp} →</PageLink> <PageLink lang={lang} path="/connect-ai">{c.footer.connectAi} →</PageLink> <PageLink lang={lang} path="/facts">{c.nav.facts} →</PageLink>
        </p>
        <RelatedAnswers lang={lang} pageKey="home" plain />
      </section>

      <section className="site-section site-wrap" aria-labelledby="say">
        <h2 id="say">{landing.say.title}</h2>
        <div className="site-say-list">
          {/* A phone shows six examples; this box, drawn as a button under them, shows the rest. No script. */}
          <input type="checkbox" id="say-more" className="site-say-toggle site-visually-hidden" />
          <div className="site-features two site-say-grid">
            {landing.say.items.map((s) => (
              <article key={s.say} className="site-feature site-say">
                <h3>{s.say}</h3>
                <p>{s.happens}</p>
              </article>
            ))}
          </div>
          <label htmlFor="say-more" className="site-btn quiet site-say-more">
            <span className="when-closed">{example.more}</span>
            <span className="when-open">{example.less}</span>
          </label>
        </div>
      </section>

      <section className="site-section site-wrap" aria-labelledby="rules">
        <h2 id="rules">{landing.rules.title}</h2>
        <p className="site-prose-lead">{landing.rules.intro}</p>
        <ul className="site-notes wide">
          {landing.rules.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>

      <section className="site-section site-wrap" aria-labelledby="platforms">
        <h2 id="platforms">{landing.platforms.title}</h2>
        <p className="site-prose-lead">{landing.platforms.lead}</p>
        <div className="site-table-wrap">
          <table className="site-table wide">
            <caption>{landing.platforms.caption}</caption>
            <thead>
              <tr>
                {landing.platforms.columns.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {landing.platforms.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {hasPage(lang, `/mcp/${r.id}`) ? (
                      <Link href={sitePath(lang, `/mcp/${r.id}`)} className="site-link">
                        {c.platforms[r.id]}
                      </Link>
                    ) : (
                      c.platforms[r.id]
                    )}
                  </th>
                  {r.cells.map((v, i) => (
                    <td key={`${r.id}-${i}`}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="site-note">{landing.platforms.note}</p>
      </section>

      <section className="site-section site-wrap" aria-labelledby="mcp-plans">
        <h2 id="mcp-plans">{landing.plans.title}</h2>
        <p className="site-prose-lead">{landing.plans.intro}</p>
        <McpPlanCards lang={lang} facts={facts} lines={rulesLines} />
        <p className="site-note">{landing.plans.note}</p>
        <p className="site-more">
          <PageLink lang={lang} path="/pricing">{c.sections.more} →</PageLink>
        </p>
      </section>

      <section className="site-section site-wrap" id="features" aria-labelledby="features-h">
        <h2 id="features-h">{landing.also.title}</h2>
        <p className="site-prose-lead">{landing.also.intro}</p>
        <AeoSection lang={lang} aeo={aeo} definition={false} howTo={false} />
        <div className="site-features">
          {landing.features.map((f, i) => {
            const slug = FEATURE_GUIDE[i] && hasPage(lang, `/guides/${FEATURE_GUIDE[i]}`) ? FEATURE_GUIDE[i] : null;
            const page = FEATURE_PAGE[i] && hasPage(lang, `/features/${FEATURE_PAGE[i]}`) ? FEATURE_PAGE[i] : null;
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
        {hasPage(lang, "/guides/ai-replies-without-inventing-prices") && (
          <p className="site-more">
            {landing.trust.text}{" "}
            <Link href={sitePath(lang, "/guides/ai-replies-without-inventing-prices")} className="site-link">
              {landing.trust.link} →
            </Link>
          </p>
        )}
      </section>

      <section className="site-section site-wrap" aria-labelledby="pricing">
        <h2 id="pricing">{landing.pricing.title}</h2>
        <p className="site-prose-lead">{landing.pricing.intro}</p>
        <PlanCards lang={lang} facts={facts} compact />
        <p className="site-note">{landing.pricing.note}</p>
        <p className="site-note">{c.pricing.checked(checkedDate(lang))}</p>
        <p className="site-more">
          <PageLink lang={lang} path="/pricing">{c.sections.more} →</PageLink>
        </p>
      </section>

      <TestimonialCards lang={lang} />

      {/* Who it is for, the local market and other countries: one line each until opened, so the page stays short. */}
      <section className="site-section site-wrap" aria-labelledby="audience">
        <details className="site-fold">
          <summary>
            <h2 id="audience">{c.sections.audience}</h2>
          </summary>
          <div className="site-features two">
            {landing.audience.map((a) => (
              <article key={a.title} className="site-feature">
                <h3>{a.title}</h3>
                <p>{a.body}</p>
              </article>
            ))}
          </div>
        </details>
        <details className="site-fold">
          <summary>
            <h2 id="market">{landing.market.title}</h2>
          </summary>
          <div className="site-prose">
            {landing.market.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          <p className="site-more">
            <PageLink lang={lang} path="/guides">{c.nav.guides} →</PageLink>
          </p>
        </details>
      </section>

      <section className="site-section site-wrap" aria-labelledby="outside">
        <details className="site-fold">
          <summary>
            <h2 id="outside">{landing.outside.title}</h2>
          </summary>
          <div className="site-prose">
            {landing.outside.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          <p className="site-more">
            <PageLink lang={lang} path="/mcp">{c.nav.mcp} →</PageLink> <PageLink lang={lang} path="/connect-ai">{c.footer.connectAi} →</PageLink>
          </p>
        </details>
      </section>

      <div className="site-wrap">
        <Faq title={c.sections.faq} items={[...landing.mcpFaq, ...landing.faq]} />
      </div>

      <section className="site-closing">
        <div className="site-wrap">
          <h2>{landing.closing.title}</h2>
          <p>{landing.closing.body}</p>
          <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
            {c.cta.startFree}
          </Link>
        </div>
      </section>
    </>
  );
}

export function GuidesIndexView({ lang }: { lang: PublicLang }) {
  const c = CHROME[lang];
  const guides = guidesFor(lang).filter((g) => hasPage(lang, `/guides/${g.slug}`));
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

export function GuideView({ lang, guide }: { lang: PublicLang; guide: Guide }) {
  const c = CHROME[lang];
  const related = guidesFor(lang).filter((g) => guide.related.includes(g.slug) && hasPage(lang, `/guides/${g.slug}`));
  // Feature pages exist only in the full languages.
  const features = isSiteLang(lang)
    ? (GUIDE_FEATURES[guide.slug] ?? []).filter((s) => hasPage(lang, `/features/${s}`)).map((slug) => ({ slug, h1: featureFor(lang, slug)?.h1 }))
    : [];
  const aeo = aeoFor(lang, `guides/${guide.slug}`);
  const updated = latestDate(guide.updated ?? CONTENT_UPDATED, aeoUpdated(`guides/${guide.slug}`));
  const date = dateLabel(lang, updated);
  return (
    <article className="site-section site-wrap site-article">
      <nav className="site-crumbs" aria-label="Breadcrumb">
        <PageLink lang={lang} path="">{c.home}</PageLink> <span aria-hidden="true">/</span> <PageLink lang={lang} path="/guides">{c.guides.title}</PageLink>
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
          {features.map((f) => (
            <li key={f.slug}>
              <Link href={sitePath(lang, `/features/${f.slug}`)}>{f.h1}</Link>
            </li>
          ))}
          {hasPage(lang, "/mcp") && (
            <li>
              <Link href={sitePath(lang, "/mcp")}>{mcpHubFor(lang).title}</Link>
            </li>
          )}
          {hasPage(lang, "/connect-ai") && (
            <li>
              <Link href={sitePath(lang, "/connect-ai")}>{c.footer.connectAi}</Link>
            </li>
          )}
        </ul>
      </section>

      <div className="site-article-cta">
        <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
          {c.cta.startFree}
        </Link>
      </div>
    </article>
  );
}

export function PricingView({ lang, facts }: { lang: PublicLang; facts: PricingFacts }) {
  const c = CHROME[lang].pricing;
  const landing = landingFor(lang);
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
        <p className="site-lead">{landing.definition}</p>
        {CHROME[lang].appNote && <p className="site-note">{CHROME[lang].appNote}</p>}
        <h2 id="mcp-plans">{landing.plans.title}</h2>
        <p className="site-prose-lead">{c.mcp.intro(facts)}</p>
        <McpPlanCards lang={lang} facts={facts} lines={{ FREE: landing.plans.rulesFree, UNLIMITED: landing.plans.rulesUnlimited }} />
        <p className="site-note">{landing.plans.note}</p>
        <AeoSection lang={lang} aeo={aeoFor(lang, "pricing")} />
        <h2 id="app-plans">{landing.also.title}</h2>
        <p className="site-prose-lead">{c.intro(facts)}</p>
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
          <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
            {CHROME[lang].cta.startFree}
          </Link>
        </div>
      </section>
    </>
  );
}
