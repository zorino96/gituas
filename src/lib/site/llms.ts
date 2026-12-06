// /llms.txt and /llms-full.txt: the site in plain markdown for AI answer engines and agents (llmstxt.org).
// Generated from the same reviewed content as the pages, so the two cannot disagree.

import { CHROME } from "./chrome";
import { CONTENT_UPDATED, guidesFor, landingFor } from "./content";
import { SITE_LANG_NAMES, SITE_LANGS, SITE_ORIGIN, siteUrl, type SiteLang } from "./langs";
import { numberIn, pricingFacts } from "./pricing";

const usd = (n: number) => `${n} US dollars`;
const iqd = (n: number) => `${numberIn("en", n)} Iraqi dinar`;

/** One line per AI plan, then the MCP plans and the top-up packs: every number comes from pricingFacts(). */
function planLines(): string[] {
  const f = pricingFacts();
  const p = CHROME.en.pricing;
  const plans = f.plans.map((r) => {
    const parts = [
      r.price === 0
        ? `free, no time limit, with a free trial of the first ${numberIn("en", r.trialOrders)} orders or ${numberIn("en", r.trialReplies)} AI replies (whichever comes first)`
        : `${usd(r.price)} per month (${iqd(r.iqd)} at the current rate), including an AI credit of ${usd(r.aiUsd)} every month (${p.credit(r.units)})`,
      r.opusUsd > 0 ? `Claude Opus for up to ${usd(r.opusUsd)} of the monthly credit, the standard model for the rest` : "standard AI model",
      `up to ${r.accounts} connected accounts per platform`,
      r.mcpUnlimited ? "MCP Unlimited included" : `MCP Free (${f.mcp[0].writesPerMonth} write actions a month)`,
    ];
    return `- ${p.plans[r.plan].name}: ${parts.join("; ")}.`;
  });
  const mcp = f.mcp.map((m) => `- ${p.mcp.plans[m.plan].name}: ${m.price === 0 ? "free" : `${usd(m.price)} per month (${iqd(m.iqd)} at the current rate)`}. ${p.mcp.plans[m.plan].blurb(m)}`);
  const top = f.topups.map((t) => `- Top-up pack: ${usd(t.usd)} of AI credit (${iqd(t.iqd)} at the current rate; ${p.credit(t.units)}), never expires.`);
  return [...plans, ``, `MCP plans:`, ...mcp, ``, `Top-ups (used after the monthly credit; AI used from them is charged at cost plus ${f.marginPct} percent):`, ...top];
}

const date = () => new Date(`${CONTENT_UPDATED}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function guideLinks(lang: SiteLang): string[] {
  return guidesFor(lang).map((g) => `- [${g.title}](${siteUrl(lang, `/guides/${g.slug}`)}): ${g.metaDescription}`);
}

export function llmsTxt(): string {
  const l = landingFor("en");
  const c = CHROME.en;
  return [
    `# Gituas`,
    ``,
    `> ${l.definition}`,
    ``,
    `Gituas (Kurdish: گیتواس) is built for Kurdistan and Iraq. The interface and the replies are in Kurdish (Sorani), Arabic and English. Plans are priced per workspace per month in US dollars, charged in Iraqi dinar at the current rate and paid through Wayl (FIB, ZainCash, QiCard, FastPay, card). Content last reviewed ${date()}.`,
    ``,
    `## Main pages`,
    `- [Home](${siteUrl("en")}): ${l.metaDescription}`,
    `- [Pricing](${siteUrl("en", "/pricing")}): ${c.pricing.metaDescription(pricingFacts())}`,
    `- [About and contact](${siteUrl("en", "/about")}): ${c.about.metaDescription}`,
    `- [Connect your AI app](${siteUrl("en", "/connect-ai")}): ${c.connectAi.metaDescription}`,
    `- [Guides](${siteUrl("en", "/guides")}): ${c.guides.intro}`,
    ``,
    `## Guides (English)`,
    ...guideLinks("en"),
    ``,
    `## Plans (per workspace per month; each paid plan includes a monthly AI credit)`,
    ...planLines(),
    ``,
    ...(["ku", "ar"] as const).flatMap((x) => [
      `## ${SITE_LANG_NAMES[x]} (${x === "ku" ? "Sorani Kurdish" : "Arabic"})`,
      `- [${CHROME[x].home}](${siteUrl(x)})`,
      `- [${CHROME[x].nav.pricing}](${siteUrl(x, "/pricing")})`,
      `- [${CHROME[x].nav.about}](${siteUrl(x, "/about")})`,
      `- [${CHROME[x].footer.connectAi}](${siteUrl(x, "/connect-ai")})`,
      ...guideLinks(x),
      ``,
    ]),
    `## Optional`,
    `- [Full text of the English pages](${SITE_ORIGIN}/llms-full.txt)`,
    `- [Privacy policy](${SITE_ORIGIN}/privacy)`,
    `- [Terms](${SITE_ORIGIN}/terms)`,
    `- [Hawalnoos](https://hawalnoos.com): a newsroom tool by the same team, for news agencies and news pages`,
    ``,
  ].join("\n");
}

export function llmsFullTxt(): string {
  const l = landingFor("en");
  const c = CHROME.en;
  const out: string[] = [`# Gituas`, ``, `> ${l.definition}`, ``, `Source: ${siteUrl("en")} · content last reviewed ${date()}`, ``];
  out.push(`## ${l.h1}`, ``, l.lead, ``);
  out.push(`### How it works`, ``, ...l.steps.map((s, i) => `${i + 1}. **${s.title}** ${s.body}`), ``);
  out.push(`### What Gituas does`, ``, ...l.features.map((f) => `- **${f.title}** ${f.body}`), ``);
  out.push(`### Who it is for`, ``, ...l.audience.map((a) => `- **${a.title}** ${a.body}`), ``);
  out.push(`### ${l.market.title}`, ``, ...l.market.paragraphs.flatMap((p) => [p, ``]));
  out.push(`### Frequently asked questions`, ``, ...l.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));

  out.push(`---`, ``, `## ${c.pricing.title}`, ``, `Source: ${siteUrl("en", "/pricing")}`, ``, c.pricing.intro(pricingFacts()), ``, c.pricing.checked(date()), ``, ...planLines(), ``);
  out.push(...c.pricing.notes(pricingFacts()).flatMap((n) => [n, ``]));
  out.push(`### Questions`, ``, ...c.pricing.faq(pricingFacts()).flatMap((f) => [`**${f.q}**`, f.a, ``]));

  out.push(`---`, ``, `## ${c.about.title}`, ``, `Source: ${siteUrl("en", "/about")}`, ``, ...c.about.paragraphs.flatMap((p) => [p, ``]), c.about.contact, ``);

  for (const g of guidesFor("en")) {
    out.push(`---`, ``, `## ${g.title}`, ``, `Source: ${siteUrl("en", `/guides/${g.slug}`)}`, ``, g.answer, ``);
    out.push(`Key points:`, ...g.keyPoints.map((k) => `- ${k}`), ``);
    for (const s of g.sections) out.push(`### ${s.h2}`, ``, ...s.paragraphs.flatMap((p) => [p, ``]), ...(s.bullets?.length ? [...s.bullets.map((b) => `- ${b}`), ``] : []));
    if (g.steps?.length) out.push(`### Steps`, ``, ...g.steps.map((s, i) => `${i + 1}. **${s.name}** ${s.text}`), ``);
    out.push(`### Questions`, ``, ...g.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  }
  return out.join("\n");
}

export const HAWALNOOS_LLMS = [
  `# Hawalnoos`,
  ``,
  `> Hawalnoos (هەواڵنووس) is a newsroom tool for news agencies and news pages in Iraqi Kurdistan and Iraq, made by the team behind Gituas. It collects stories from the desk's chosen sources, drafts short Sorani posts with AI, makes branded cards and publishes them to Facebook and Instagram, by hand or automatically.`,
  ``,
  `- It follows RSS feeds and news APIs and filters by topic, by keywords or by a prompt written by the desk.`,
  `- It writes facts-only drafts in Sorani from a headline and snippet, never copying the source text or images.`,
  `- Cards use the desk's own colours, logo and frame, and a section (breaking news, sports, economy) can have its own frame.`,
  `- An autopilot can prepare drafts or publish to Facebook and Instagram; TikTok and YouTube need a person's approval.`,
  `- Teams have roles (owner, editor-in-chief, editor).`,
  ``,
  `Website: https://hawalnoos.com`,
  `Gituas (creators and businesses): https://gituas.com`,
  ``,
].join("\n");
