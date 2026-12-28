// The bodies of the /mcp pages: the hub and one page per platform. The tool lists come from the server's own catalog
// (src/lib/mcp/catalog.ts), so a page never lists a tool the AI does not see.

import Link from "next/link";
import { Fragment } from "react";

import { mcpOfferLine } from "@/lib/billing/mcp-offer-words";
import { numberIn } from "@/lib/site/pricing";
import { aeoFor, aeoUpdated, latestDate } from "@/lib/site/aeo";
import type { AeoPageKey } from "@/lib/site/aeo-types";
import { CHROME } from "@/lib/site/chrome";
import { compareFor, compareSlugs, FACTS_UPDATED, factsFor, featureFor, featureSlugs, guidesFor, mcpHubFor, mcpPlatformFor, mcpUiFor, MCP_UPDATED } from "@/lib/site/content";
import { hasPage } from "@/lib/site/coverage";
import { sitePath, SITE_PLATFORMS, type PublicLang, type SitePlatform, type SiteLang } from "@/lib/site/langs";
import type { SiteTool } from "@/lib/site/telegram-tools";
import type { PublicTool } from "@/lib/mcp/catalog";
import { CLAUDE_DIRECTORY_URL, MCP_LISTS } from "@/lib/mcp/public-info";
import { AeoSection, RelatedAnswers } from "./aeo-views";
import { PageLink, signupHref } from "./page-link";
import { dateLabel, Faq } from "./views";

export const MCP_URL = "https://gituas.com/mcp";

/** "Available in the Claude Directory": the one-click way to add Gituas to Claude. Opens the listing in a new tab. */
export function ClaudeDirectoryBadge({ lang }: { lang: PublicLang }) {
  const d = CHROME[lang].connectAi.directory;
  return (
    <aside className="site-directory" aria-label={d.label}>
      <p className="site-directory-label">{d.label}</p>
      <p className="site-directory-note">{d.note}</p>
      <a className="site-btn big" href={CLAUDE_DIRECTORY_URL} target="_blank" rel="noopener" data-claude-directory="">
        {d.cta} <span aria-hidden="true">↗</span>
      </a>
    </aside>
  );
}

/** One small line under the badge: the other public MCP lists that carry Gituas (Glama and MCP Hunter ask for a followed link back from this site). */
export function AlsoListed({ lang }: { lang: PublicLang }) {
  return (
    <p className="site-note">
      {CHROME[lang].connectAi.alsoListed}{" "}
      {MCP_LISTS.map((l, i) => (
        <Fragment key={l.url}>
          {i > 0 ? <span aria-hidden="true"> · </span> : null}
          <a href={l.url} target="_blank" rel="noopener">
            <bdi>{l.name}</bdi>
          </a>
        </Fragment>
      ))}
    </p>
  );
}

/** Guides that lead on from each platform's page (slugs are checked by tests/site/pages.test.ts). */
export const PLATFORM_GUIDES: Record<SitePlatform | "hub", string[]> = {
  hub: ["automatic-replies-facebook-instagram-comments", "ai-replies-without-inventing-prices", "kurdish-arabic-sellers-in-europe"],
  facebook: ["automatic-replies-facebook-instagram-comments", "answer-facebook-page-comments-with-claude", "reply-to-messenger-messages-with-claude", "schedule-instagram-facebook-posts-from-claude", "boost-which-post-and-audience"],
  instagram: ["automatic-replies-facebook-instagram-comments", "reply-to-instagram-comments-with-claude", "reply-to-instagram-dms-with-claude", "schedule-instagram-facebook-posts-from-claude", "boost-which-post-and-audience"],
  whatsapp: ["kurdish-voice-notes-and-orders", "send-whatsapp-messages-from-claude", "ai-replies-without-inventing-prices"],
  tiktok: ["boost-which-post-and-audience", "kurdish-ai-video-ads"],
  youtube: ["upload-to-youtube-from-claude", "kurdish-ai-video-ads", "sell-on-social-media-iraq-kurdistan"],
  telegram: ["connect-telegram-bot", "ai-replies-without-inventing-prices", "kurdish-voice-notes-and-orders"],
};

const fill = (t: string, vars: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (w, k: string) => (k in vars ? String(vars[k]) : w));

/** The tools of one group, each with its English name and what kind of action it is. */
export function ToolList({ lang, tools }: { lang: PublicLang; tools: SiteTool[] }) {
  const ui = mcpUiFor(lang);
  return (
    <ul>
      {tools.map((t) => (
        <li key={t.name}>
          <code dir="ltr">{t.name}</code>: <bdi>{t.title}</bdi> ({t.readOnly ? ui.readOnly : t.destructive ? ui.destructive : ui.writes})
        </li>
      ))}
    </ul>
  );
}

export function Crumbs({ lang, items }: { lang: PublicLang; items: { href?: string; name: string }[] }) {
  const c = CHROME[lang];
  return (
    <nav className="site-crumbs" aria-label="Breadcrumb">
      <PageLink lang={lang} path="">{c.home}</PageLink>
      {items.map((i) => (
        <span key={i.name}>
          {" "}
          <span aria-hidden="true">/</span> {i.href ? <Link href={i.href}>{i.name}</Link> : i.name}
        </span>
      ))}
    </nav>
  );
}

function RelatedGuides({ lang, slugs }: { lang: PublicLang; slugs: string[] }) {
  const ui = mcpUiFor(lang);
  const guides = guidesFor(lang).filter((g) => slugs.includes(g.slug) && hasPage(lang, `/guides/${g.slug}`));
  if (guides.length === 0) return null;
  return (
    <section>
      <h2>{ui.guidesTitle}</h2>
      <ul>
        {guides.map((g) => (
          <li key={g.slug}>
            <Link href={sitePath(lang, `/guides/${g.slug}`)}>{g.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The date of the last real edit of an MCP page: the newer of the MCP copy and the page's answer-engine copy. */
const mcpDate = (key: AeoPageKey) => latestDate(MCP_UPDATED, aeoUpdated(key));

function Updated({ lang, date }: { lang: PublicLang; date: string }) {
  const ui = mcpUiFor(lang);
  return (
    <p className="site-updated">
      {ui.updated}: <time dateTime={date}>{dateLabel(lang, date)}</time>
    </p>
  );
}

export function McpHubView({ lang, tools }: { lang: PublicLang; tools: PublicTool[] }) {
  const c = CHROME[lang];
  const ui = mcpUiFor(lang);
  const hub = mcpHubFor(lang);
  const general = tools.filter((t) => t.platform === "general");
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ name: c.nav.mcp }]} />
      <h1>{hub.h1}</h1>
      <Updated lang={lang} date={mcpDate("mcp")} />
      <p className="site-answer">{hub.answer}</p>
      <p><strong>{mcpOfferLine(lang, (n) => numberIn(lang, n))}</strong></p>
      <p dir="ltr" style={{ textAlign: "start", overflowWrap: "anywhere" }}>
        <code>{MCP_URL}</code>
      </p>
      <ClaudeDirectoryBadge lang={lang} />
      <AlsoListed lang={lang} />
      <AeoSection lang={lang} aeo={aeoFor(lang, "mcp")} howTo={false} />

      {hub.sections.map((s) => (
        <section key={s.h2}>
          <h2>{s.h2}</h2>
          {s.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
      ))}

      <section>
        <h2>{ui.platformsTitle}</h2>
        <ul>
          {SITE_PLATFORMS.filter((p) => hasPage(lang, `/mcp/${p}`)).map((p) => (
            <li key={p}>
              <Link href={sitePath(lang, `/mcp/${p}`)}>{fill(ui.platformLink, { platform: c.platforms[p] })}</Link>: {hub.platformCards[p]}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>{hub.generalTitle}</h2>
        <p>{hub.generalText}</p>
        <p>{fill(ui.toolsIntroGeneral, { n: general.length })}</p>
        <ToolList lang={lang} tools={general} />
      </section>

      <section>
        <h2>{ui.stepsTitle}</h2>
        <p>{ui.connectLead}</p>
        {/* The same steps the page states as its HowTo (mcp/page.tsx), so the markup only describes what is visible. */}
        <ol className="site-ol">
          {c.connectAi.clients.map((x) => (
            <li key={x.name}>
              <strong>{x.name}:</strong> {x.how}
            </li>
          ))}
        </ol>
        <p>
          <PageLink lang={lang} path="/connect-ai">{ui.connectLink}</PageLink>
        </p>
      </section>

      <Faq title={ui.faqTitle} items={hub.faq} />
      <RelatedGuides lang={lang} slugs={PLATFORM_GUIDES.hub} />
      <RelatedAnswers lang={lang} pageKey="mcp" />

      <div className="site-article-cta">
        <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
          {c.cta.startFree}
        </Link>
      </div>
    </article>
  );
}

export function McpPlatformView({ lang, platform, tools }: { lang: PublicLang; platform: SitePlatform; tools: SiteTool[] }) {
  const c = CHROME[lang];
  const ui = mcpUiFor(lang);
  const p = mcpPlatformFor(lang, platform);
  const name = c.platforms[platform];
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ href: hasPage(lang, "/mcp") ? sitePath(lang, "/mcp") : undefined, name: c.nav.mcp }, { name }]} />
      <h1>{p.h1}</h1>
      <Updated lang={lang} date={mcpDate(`mcp/${platform}`)} />
      <p className="site-answer">{p.intro}</p>
      <p dir="ltr" style={{ textAlign: "start", overflowWrap: "anywhere" }}>
        <code>{MCP_URL}</code>
      </p>
      <AeoSection lang={lang} aeo={aeoFor(lang, `mcp/${platform}`)} howTo={false} />

      <section>
        <h2>{ui.asksTitle}</h2>
        <ul>
          {p.asks.map((a) => (
            <li key={a}>
              <q>{a}</q>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>{ui.toolsTitle}</h2>
        <p>{fill(ui.toolsIntro, { n: tools.length, platform: name })}</p>
        <ToolList lang={lang} tools={tools} />
      </section>

      <section>
        <h2>{ui.confirmTitle}</h2>
        <p>{p.confirmNote}</p>
      </section>

      <section>
        <h2>{ui.limitsTitle}</h2>
        <ul>
          {p.limits.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>{ui.stepsTitle}</h2>
        <ol className="site-ol">
          {p.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <p>
          <PageLink lang={lang} path="/connect-ai">{ui.connectLink}</PageLink> · <PageLink lang={lang} path="/mcp">{ui.hubLink}</PageLink>
        </p>
      </section>

      <Faq title={ui.faqTitle} items={p.faq} />
      <RelatedGuides lang={lang} slugs={PLATFORM_GUIDES[platform]} />
      <RelatedAnswers lang={lang} pageKey={`mcp/${platform}`} />

      <div className="site-article-cta">
        <Link href={signupHref(lang)} className="site-btn big" prefetch={false}>
          {c.cta.startFree}
        </Link>
      </div>
    </article>
  );
}

/** The /facts page: each section is a list of label and value, so a person or an assistant can quote one line. */
export function FactsView({ lang, tools }: { lang: SiteLang; tools: number }) {
  const c = CHROME[lang];
  const f = factsFor(lang, tools);
  const updated = latestDate(FACTS_UPDATED, aeoUpdated("facts"));
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ name: c.nav.facts }]} />
      <h1>{f.h1}</h1>
      <p className="site-updated">
        {c.guides.updated}: <time dateTime={updated}>{dateLabel(lang, updated)}</time>
      </p>
      <p className="site-answer">{f.intro}</p>
      <AeoSection lang={lang} aeo={aeoFor(lang, "facts")} howTo={false} />
      {f.sections.map((s) => (
        <section key={s.h2}>
          <h2>{s.h2}</h2>
          <ul>
            {s.rows.map((r) => (
              <li key={r.label}>
                <strong>{r.label}</strong>: <bdi>{r.value}</bdi>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Faq title={c.sections.faq} items={f.faq} />
      <p>
        <Link href={sitePath(lang, "/pricing")}>{c.nav.pricing}</Link> · <Link href={sitePath(lang, "/mcp")}>{c.nav.mcp}</Link> · <Link href={sitePath(lang, "/connect-ai")}>{c.footer.connectAi}</Link>
      </p>
    </article>
  );
}

/** A feature page: the direct answer first, then the details, the steps, what it will not do, and the guide it leads into. */
export function FeatureView({ lang, slug }: { lang: SiteLang; slug: string }) {
  const c = CHROME[lang];
  const f = featureFor(lang, slug)!;
  const guide = guidesFor(lang).find((g) => g.slug === f.guide);
  const key: AeoPageKey = `features/${slug}`;
  const updated = latestDate(f.updated, aeoUpdated(key));
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ name: c.sections.features }]} />
      <h1>{f.h1}</h1>
      <p className="site-updated">
        {c.guides.updated}: <time dateTime={updated}>{dateLabel(lang, updated)}</time>
      </p>
      <p className="site-answer">{f.answer}</p>
      <AeoSection lang={lang} aeo={aeoFor(lang, key)} howTo={false} />
      {f.details.map((d) => (
        <section key={d.h2}>
          <h2>{d.h2}</h2>
          {d.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
      ))}
      <section>
        <h2>{c.guides.steps}</h2>
        <ol className="site-ol">
          {f.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
      <section>
        <h2>{mcpUiFor(lang).limitsTitle}</h2>
        <ul>
          {f.wontDo.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </section>
      <Faq title={c.guides.faq} items={f.faq} />
      <RelatedAnswers lang={lang} pageKey={key} />
      {guide && (
        <section>
          <h2>{c.sections.read}</h2>
          <p>
            <Link href={sitePath(lang, `/guides/${guide.slug}`)}>{guide.title}</Link>
          </p>
          <CompareLinks lang={lang} />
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

/** A source address written in a paragraph becomes a link, so a reader can check a competitor's page. */
const withLinks = (text: string) =>
  text.split(/(https:\/\/\S+)/).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} rel="noopener nofollow" dir="ltr" style={{ overflowWrap: "anywhere" }}>
        {part.slice("https://".length)}
      </a>
    ) : (
      part
    ),
  );

/** A comparison page: the direct answer, a table of what differs, and when the simpler tool is enough. */
export function CompareView({ lang, slug }: { lang: SiteLang; slug: string }) {
  const c = CHROME[lang];
  const p = compareFor(lang, slug)!;
  const guide = guidesFor(lang).find((g) => g.slug === p.guide);
  const key: AeoPageKey = `compare/${slug}`;
  const updated = latestDate(p.updated, aeoUpdated(key));
  return (
    <article className="site-section site-wrap site-article">
      <Crumbs lang={lang} items={[{ name: p.h1 }]} />
      <h1>{p.h1}</h1>
      <p className="site-updated">
        {c.guides.updated}: <time dateTime={updated}>{dateLabel(lang, updated)}</time>
      </p>
      <p className="site-answer">{p.answer}</p>
      <AeoSection lang={lang} aeo={aeoFor(lang, key)} howTo={false} />
      <div className="site-table-wrap">
        <table className="site-table">
          <caption className="site-visually-hidden">{p.h1}</caption>
          <thead>
            <tr>
              <th scope="col">{p.columns.aspect}</th>
              <th scope="col">{p.columns.bot}</th>
              <th scope="col">{p.columns.gituas}</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.aspect}>
                <th scope="row">{r.aspect}</th>
                <td>{r.bot}</td>
                <td>{r.gituas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.details.map((d) => (
        <section key={d.h2}>
          <h2>{d.h2}</h2>
          {d.paragraphs.map((x) => (
            <p key={x}>{withLinks(x)}</p>
          ))}
        </section>
      ))}
      <section>
        <h2>{p.whenTitle ?? p.columns.bot}</h2>
        <ul>
          {p.whenBot.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </section>
      <Faq title={c.guides.faq} items={p.faq} />
      <section>
        <h2>{mcpUiFor(lang).moreTitle}</h2>
        <ul>
          {guide && (
            <li>
              <Link href={sitePath(lang, `/guides/${guide.slug}`)}>{guide.title}</Link>
            </li>
          )}
          {featureSlugs().map((s) => (
            <li key={s}>
              <Link href={sitePath(lang, `/features/${s}`)}>{featureFor(lang, s)?.h1}</Link>
            </li>
          ))}
          {compareSlugs()
            .filter((s) => s !== slug)
            .map((s) => (
              <li key={s}>
                <Link href={sitePath(lang, `/compare/${s}`)}>{compareFor(lang, s)?.h1}</Link>
              </li>
            ))}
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

/** The comparison pages that mention this feature, as a list for a feature page to link to. */
export function CompareLinks({ lang }: { lang: SiteLang }) {
  return (
    <ul>
      {compareSlugs().map((s) => (
        <li key={s}>
          <Link href={sitePath(lang, `/compare/${s}`)}>{compareFor(lang, s)?.h1}</Link>
        </li>
      ))}
    </ul>
  );
}
