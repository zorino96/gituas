// /llms.txt and /llms-full.txt: the site in plain markdown for AI answer engines and agents (llmstxt.org).
// Generated from the same reviewed content as the pages, so the two cannot disagree.

import { mcpOfferLine } from "@/lib/billing/mcp-offer-words";
import { aeoFor } from "./aeo";
import type { AeoPageCopy, AeoPageKey, AeoTable } from "./aeo-types";
import { CHROME } from "./chrome";
import { answerFor, answerSlugs, CONTENT_UPDATED, compareFor, compareSlugs, factsFor, featureFor, featureSlugs, guidesFor, landingFor, mcpHubFor, mcpPlatformFor } from "./content";
import { telegramPublicTools, type SiteTool } from "./telegram-tools";
import { hasPage } from "./coverage";
import { PARTIAL_LANGS, SITE_LANG_NAMES, SITE_ORIGIN, SITE_PLATFORMS, siteUrl, type McpPlatform, type PublicLang, type SitePath } from "./langs";
import { SITE_PAGES } from "./pages";
import { mcpRows, numberIn, planRows, pricingFacts } from "./pricing";
import { publicTools, type PublicTool } from "@/lib/mcp/catalog";
import { CLAUDE_DIRECTORY_URL } from "@/lib/mcp/public-info";
import { MCP_SCOPES } from "@/lib/mcp/tokens";

const usd = (n: number) => `${n} US dollars`;

/** The MCP plans first, then one line per AI plan and the top-up packs: every number comes from pricingFacts(). */
function planLines(): string[] {
  const f = pricingFacts();
  const p = CHROME.en.pricing;
  const plans = f.plans.map((r, i) => {
    const parts = [
      r.price === 0
        ? `free, no time limit, with a free trial of the first ${numberIn("en", r.trialOrders)} orders or ${numberIn("en", r.trialReplies)} AI replies (whichever comes first)`
        : `${usd(r.price)} per month, including an AI credit of ${usd(r.aiUsd)} every month (${p.credit(r.units)})`,
      `chat models: ${p.rows.models(r, i === 0 ? null : p.plans[f.plans[i - 1].plan].name)}`,
      `up to ${r.accounts} connected accounts per platform`,
      r.mcpUnlimited ? "MCP Unlimited included" : `MCP Free (${f.mcp[0].writesPerMonth} posts, ${f.mcp[0].repliesPerMonth} comment replies and ${f.mcp[0].messagesPerMonth} messages a month, reading free up to ${f.mcp[0].readsPerDay} platform reads a day)`,
    ];
    return `- ${p.plans[r.plan].name}: ${parts.join("; ")}.`;
  });
  const mcp = f.mcp.map((m) => `- ${p.mcp.plans[m.plan].name}: ${m.price === 0 ? "free" : `${usd(m.price)} per month`}. ${p.mcp.plans[m.plan].blurb(m)}`);
  const top = f.topups.map((t) => `- Top-up pack: ${usd(t.usd)} of AI credit (${p.credit(t.units)}), never expires.`);
  return [`MCP plans (for Claude and other AI apps):`, ...mcp, ``, `The app's own plans:`, ...plans, ``, `Top-ups (the monthly credit is used first; when smart replies and videos have used their part of it, the top-up balance pays for them; AI used from a top-up is charged at cost plus ${f.marginPct} percent):`, ...top];
}

/** The newest real edit date across the registered pages and the guides (ISO). */
export function lastReviewed(): string {
  const dates = [...SITE_PAGES.map((p) => p.updated), ...guidesFor("en").map((g) => g.updated ?? CONTENT_UPDATED)];
  return dates.reduce((a, b) => (b > a ? b : a));
}
const date = () => new Date(`${lastReviewed()}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The English name and one-line description of a registered page, for the "Main pages" list. */
function pageLine(path: SitePath): { title: string; description: string } {
  const c = CHROME.en;
  switch (path) {
    case "":
      return { title: "Home", description: landingFor("en").metaDescription };
    case "/pricing":
      return { title: "Pricing", description: c.pricing.metaDescription(pricingFacts()) };
    case "/about":
      return { title: "About and contact", description: c.about.metaDescription };
    case "/connect-ai":
      return { title: "Connect your AI app", description: c.connectAi.metaDescription };
    case "/guides":
      return { title: "Guides", description: c.guides.intro };
    default: {
      const own = SITE_PAGES.find((p) => p.path === path)?.llms;
      if (own) return own;
      const last = path.split("/").filter(Boolean).pop() ?? "";
      return { title: last.replace(/[-_]/g, " ").replace(/^./, (x) => x.toUpperCase()), description: `Page of the Gituas website: ${siteUrl("en", path)}` };
    }
  }
}

const PLATFORM_HEADS: Record<McpPlatform | "general", string> = {
  general: "Across platforms and the workspace",
  facebook: "Facebook",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  tiktok: "TikTok",
  youtube: "YouTube",
};

/** Telegram's tools are not in the public catalog (and so not in its count): they are listed after it, apart. */
const TELEGRAM_HEAD = "Telegram (a separate set, offered to a workspace that has Telegram on)";

/** Owner alerts on Telegram, as llms.txt says it: only what Telegram allows (the owner presses Start, alerts reach only that chat). */
const TELEGRAM_ALERTS_LINE =
  "A shop owner can also link their own Telegram to the shop's bot, from the Telegram page or with a one-time link that an AI app makes. The bot then sends the owner short alerts on Telegram: a message waiting on any platform, a new order, a connected account that stopped working, a plan that ends. The owner presses Start themselves, alerts reach only that chat and only while the bot works, and the bot never answers that chat as a buyer.";

/** The first sentence of a tool's description, cut at a sentence end and kept short. */
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const m = flat.match(/^.{20,220}?[.!?](?=\s|$)/);
  return (m ? m[0] : flat.slice(0, 200)).trim();
}

/** The "## MCP server" section: address, sign-in, scopes, MCP plan and the tools by platform (all read from the server's own lists). */
function mcpSection(full: boolean): string[] {
  const free = mcpRows().find((m) => m.plan === "FREE")!;
  const unl = mcpRows().find((m) => m.plan === "UNLIMITED")!;
  const included = planRows().filter((r) => r.mcpUnlimited).map((r) => CHROME.en.pricing.plans[r.plan].name);
  const tools = publicTools();
  const telegramTools = telegramPublicTools();
  const byPlatform = (Object.keys(PLATFORM_HEADS) as (McpPlatform | "general")[]).map((p) => ({ p, list: tools.filter((t) => t.platform === p) })).filter((g) => g.list.length);
  const line = (t: SiteTool) => (full ? `- \`${t.name}\`: ${t.title}${t.readOnly ? " (read only)" : ""}. ${firstSentence(t.description)}` : `- \`${t.name}\`: ${t.title}${t.readOnly ? " (read only)" : ""}`);
  const hasMcpPage = SITE_PAGES.some((p) => p.path === "/mcp");
  return [
    `## MCP server`,
    ``,
    `Gituas has an MCP server, so an AI app such as Claude or ChatGPT can work with the accounts a person has connected to Gituas.`,
    `- Address: ${SITE_ORIGIN}/mcp (streamable HTTP, sign in with OAuth 2.1)`,
    `- Claude Directory: ${CLAUDE_DIRECTORY_URL} (Gituas is listed in the Claude connector directory: open the page, press Connect and sign in to Gituas)`,
    `- Permissions (scopes) a person can grant: ${MCP_SCOPES.join(", ")}`,
    `- MCP Free: ${free.writesPerMonth} posts, ${free.repliesPerMonth} comment replies and ${free.messagesPerMonth} messages a month, with reading free up to ${free.readsPerDay} platform reads a day. MCP Unlimited: ${usd(unl.price)} per month with no monthly cap${included.length ? `, included in ${included.join(" and ")}` : ""}. ${mcpOfferLine("en")}`,
    `- Set-up guide: ${siteUrl("en", "/connect-ai")}${hasMcpPage ? `\n- MCP overview: ${siteUrl("en", "/mcp")}` : ""}`,
    ``,
    `${tools.length} tools, by platform:`,
    ``,
    ...byPlatform.flatMap((g) => [`### ${PLATFORM_HEADS[g.p]}`, ...g.list.map(line), ``]),
    `${telegramTools.length} more tools, for Telegram (not counted above):`,
    ``,
    TELEGRAM_ALERTS_LINE,
    ``,
    `### ${TELEGRAM_HEAD}`,
    ...telegramTools.map(line),
    ``,
  ];
}

function connectAiSection(): string[] {
  const c = CHROME.en.connectAi;
  return [
    `---`,
    ``,
    `## ${c.title}`,
    ``,
    `Source: ${siteUrl("en", "/connect-ai")}`,
    ``,
    c.intro,
    ``,
    `### ${c.urlTitle}`,
    ``,
    `${SITE_ORIGIN}/mcp`,
    ``,
    c.urlNote,
    ``,
    `### ${c.clientsTitle}`,
    ``,
    ...c.clients.map((x) => `- **${x.name}** ${x.how}`),
    ``,
    `### ${c.permsTitle}`,
    ``,
    ...c.perms.map((x) => `- ${x}`),
    ``,
    `### ${c.rulesTitle}`,
    ``,
    ...c.rules.map((x) => `- ${x}`),
    ``,
    `### ${c.cannotTitle}`,
    ``,
    ...c.cannot.map((x) => `- ${x}`),
    ``,
    c.privacy,
    ``,
  ];
}

/** A table as markdown: a caption line, a header row, one row per line. */
function tableLines(t: AeoTable): string[] {
  const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`;
  return [`${t.caption}:`, ``, row(t.columns), row(t.columns.map(() => "---")), ...t.rows.map((r) => row([r.head, ...r.cells])), ``];
}

/** The answer-engine copy of a page in English: its definition, each question with its direct answer (and list or table), and its how-to. */
function copyLines(a: AeoPageCopy): string[] {
  const out: string[] = [];
  if (a.definition) out.push(a.definition.text, ``);
  for (const b of a.blocks) {
    out.push(`### ${b.q}`, ``, b.a, ``);
    if (b.list) out.push(...b.list.items.map((x, i) => (b.list!.ordered ? `${i + 1}. ${x}` : `- ${x}`)), ``);
    if (b.table) out.push(...tableLines(b.table));
  }
  if (a.howTo) out.push(`### ${a.howTo.name}`, ``, ...(a.howTo.description ? [a.howTo.description, ``] : []), ...a.howTo.steps.map((s, i) => `${i + 1}. **${s.name}** ${s.text}`), ``);
  return out;
}
const aeoLines = (key: AeoPageKey): string[] => copyLines(aeoFor("en", key));

function guideLinks(lang: PublicLang): string[] {
  return guidesFor(lang)
    .filter((g) => hasPage(lang, `/guides/${g.slug}`))
    .map((g) => `- [${g.title}](${siteUrl(lang, `/guides/${g.slug}`)}): ${g.metaDescription}`);
}

/** Spanish and Portuguese have only some pages: only those are listed, and a language with none has no section. */
function partialSections(): string[] {
  return PARTIAL_LANGS.flatMap((x) => {
    const c = CHROME[x];
    const main = (
      [
        ["", c.home],
        ["/pricing", c.nav.pricing],
        ["/about", c.nav.about],
        ["/connect-ai", c.footer.connectAi],
      ] as const
    )
      .filter(([path]) => hasPage(x, path))
      .map(([path, title]) => `- [${title}](${siteUrl(x, path)})`);
    const lines = [...main, ...guideLinks(x)];
    return lines.length ? [`## ${SITE_LANG_NAMES[x]} (${x === "es" ? "Spanish" : "Portuguese"})`, ...lines, ``] : [];
  });
}

export function llmsTxt(): string {
  const l = landingFor("en");
  const c = CHROME.en;
  return [
    `# Gituas`,
    ``,
    `> ${l.definition}`,
    ``,
    `Gituas connects Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram to Claude, ChatGPT and other AI apps through MCP, so a person can post, schedule, reply and set standing rules from a chat. It also has its own app on the web, with automatic replies, orders and video ads. A shop owner can get short alerts about the shop (a message waiting, a new order, a connected account that stopped working, a plan ending) in their own Telegram, once they link it to the shop's Telegram bot and press Start. It works in any country. The interface is in English, Arabic and Kurdish (Gituas is written گیتواس in Kurdish); automatic replies are in those languages and, for shops outside Iraq, in Spanish and Portuguese too. Plans are priced per workspace per month in US dollars, paid by bank card (Visa, Mastercard and other credit cards) through Wayl. Content last reviewed ${date()}.`,
    ``,
    `## Main pages`,
    ...SITE_PAGES.map((p) => {
      const x = pageLine(p.path);
      return `- [${x.title}](${siteUrl("en", p.path)}): ${x.description}`;
    }),
    ``,
    ...mcpSection(false),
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
    ...partialSections(),
    `## Optional`,
    `- [Full text of the English pages](${SITE_ORIGIN}/llms-full.txt)`,
    `- [Privacy policy](${SITE_ORIGIN}/privacy)`,
    `- [Terms](${SITE_ORIGIN}/terms)`,
    ``,
  ].join("\n");
}

export function llmsFullTxt(): string {
  const l = landingFor("en");
  const c = CHROME.en;
  const out: string[] = [`# Gituas`, ``, `> ${l.definition}`, ``, `Source: ${siteUrl("en")} · content last reviewed ${date()}`, ``];
  out.push(`## ${l.h1}`, ``, l.lead, ``);
  out.push(`### How it works`, ``, ...l.steps.map((s, i) => `${i + 1}. **${s.title}** ${s.body}`), ``);
  out.push(`### ${l.say.title}`, ``, ...l.say.items.map((s) => `- **${s.say}** ${s.happens}`), ``);
  out.push(`### ${l.rules.title}`, ``, l.rules.intro, ``, ...l.rules.points.map((x) => `- ${x}`), ``);
  out.push(`### ${l.platforms.title}`, ``, l.platforms.lead, ``, ...tableLines({ caption: l.platforms.caption, columns: l.platforms.columns, rows: l.platforms.rows.map((r) => ({ head: CHROME.en.platforms[r.id], cells: r.cells })) }), l.platforms.note, ``);
  out.push(`### ${l.plans.title}`, ``, l.plans.intro, ``, l.plans.rulesFree, ``, l.plans.rulesUnlimited, ``, l.plans.note, ``);
  out.push(`### Questions about the MCP server`, ``, ...l.mcpFaq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  out.push(`## ${l.also.title}`, ``, l.also.intro, ``);
  out.push(...aeoLines("home"));
  out.push(`### What Gituas does`, ``, ...l.features.map((f) => `- **${f.title}** ${f.body}`), ``);
  out.push(`### Who it is for`, ``, ...l.audience.map((a) => `- **${a.title}** ${a.body}`), ``);
  out.push(`### ${l.market.title}`, ``, ...l.market.paragraphs.flatMap((p) => [p, ``]));
  out.push(`### ${l.outside.title}`, ``, ...l.outside.paragraphs.flatMap((p) => [p, ``]));
  out.push(`### Frequently asked questions`, ``, ...l.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));

  out.push(`---`, ``, ...mcpSection(true));
  out.push(...connectAiSection());
  out.push(...aeoLines("connect-ai"));

  // The MCP server first: its tools, the set-up page, the overview and each platform's page.
  const hub = mcpHubFor("en");
  out.push(`---`, ``, `## ${hub.h1}`, ``, `Source: ${siteUrl("en", "/mcp")}`, ``, hub.answer, ``, ...aeoLines("mcp"));
  for (const s of hub.sections) out.push(`### ${s.h2}`, ``, ...s.paragraphs.flatMap((p) => [p, ``]));
  out.push(`### Questions`, ``, ...hub.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  for (const platform of SITE_PLATFORMS) {
    const p = mcpPlatformFor("en", platform);
    out.push(`---`, ``, `## ${p.h1}`, ``, `Source: ${siteUrl("en", `/mcp/${platform}`)}`, ``, p.intro, ``, ...aeoLines(`mcp/${platform}`));
    out.push(`### ${CHROME.en.platforms[platform]}: what people ask their AI app to do`, ``, ...p.asks.map((x) => `- ${x}`), ``);
    out.push(`### Limits`, ``, ...p.limits.map((x) => `- ${x}`), ``);
    out.push(`### Questions`, ``, ...p.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  }
  out.push(`---`, ``, `## ${c.pricing.title}`, ``, `Source: ${siteUrl("en", "/pricing")}`, ``, c.pricing.intro(pricingFacts()), ``, ...aeoLines("pricing"), c.pricing.checked(date()), ``, ...planLines(), ``);
  out.push(...c.pricing.notes(pricingFacts()).flatMap((n) => [n, ``]));
  out.push(`### Questions`, ``, ...c.pricing.faq(pricingFacts()).flatMap((f) => [`**${f.q}**`, f.a, ``]));

  out.push(`---`, ``, `## ${c.about.title}`, ``, `Source: ${siteUrl("en", "/about")}`, ``, ...c.about.paragraphs.flatMap((p) => [p, ``]), ...aeoLines("about"), c.about.contact, ``);

  for (const g of guidesFor("en")) {
    out.push(`---`, ``, `## ${g.title}`, ``, `Source: ${siteUrl("en", `/guides/${g.slug}`)}`, ``, g.answer, ``, ...aeoLines(`guides/${g.slug}`));
    out.push(`Key points:`, ...g.keyPoints.map((k) => `- ${k}`), ``);
    for (const s of g.sections) out.push(`### ${s.h2}`, ``, ...s.paragraphs.flatMap((p) => [p, ``]), ...(s.bullets?.length ? [...s.bullets.map((b) => `- ${b}`), ``] : []));
    if (g.steps?.length) out.push(`### Steps`, ``, ...g.steps.map((s, i) => `${i + 1}. **${s.name}** ${s.text}`), ``);
    out.push(`### Questions`, ``, ...g.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  }

  // Then the other pages that are not guides: the facts, the feature pages, the comparison and the answer pages.
  const facts = factsFor("en", publicTools().length);
  out.push(`---`, ``, `## ${facts.h1}`, ``, `Source: ${siteUrl("en", "/facts")}`, ``, facts.intro, ``, ...aeoLines("facts"));
  for (const sec of facts.sections) out.push(`### ${sec.h2}`, ``, ...sec.rows.map((r) => `- **${r.label}**: ${r.value}`), ``);
  out.push(`### Questions`, ``, ...facts.faq.flatMap((f) => [`**${f.q}**`, f.a, ``]));
  for (const slug of featureSlugs()) {
    const f = featureFor("en", slug)!;
    out.push(`---`, ``, `## ${f.h1}`, ``, `Source: ${siteUrl("en", `/features/${slug}`)}`, ``, f.answer, ``, ...aeoLines(`features/${slug}`));
    for (const d of f.details) out.push(`### ${d.h2}`, ``, ...d.paragraphs.flatMap((p) => [p, ``]));
    out.push(`### Steps`, ``, ...f.steps.map((x, i) => `${i + 1}. ${x}`), ``, `### What it will not do`, ``, ...f.wontDo.map((x) => `- ${x}`), ``);
    out.push(`### Questions`, ``, ...f.faq.flatMap((q) => [`**${q.q}**`, q.a, ``]));
  }
  for (const slug of compareSlugs()) {
    const p = compareFor("en", slug)!;
    out.push(`---`, ``, `## ${p.h1}`, ``, `Source: ${siteUrl("en", `/compare/${slug}`)}`, ``, p.answer, ``, ...aeoLines(`compare/${slug}`));
    out.push(...tableLines({ caption: p.h1, columns: [p.columns.aspect, p.columns.bot, p.columns.gituas], rows: p.rows.map((r) => ({ head: r.aspect, cells: [r.bot, r.gituas] })) }));
    for (const d of p.details) out.push(`### ${d.h2}`, ``, ...d.paragraphs.flatMap((x) => [x, ``]));
    out.push(`### ${p.columns.bot}`, ``, ...p.whenBot.map((x) => `- ${x}`), ``);
    out.push(`### Questions`, ``, ...p.faq.flatMap((q) => [`**${q.q}**`, q.a, ``]));
  }
  for (const slug of answerSlugs()) {
    const a = answerFor("en", slug, publicTools().length)!;
    out.push(`---`, ``, `## ${a.h1}`, ``, `Source: ${siteUrl("en", `/answers/${slug}`)}`, ``, a.answer, ``);
    out.push(...copyLines(a));
    out.push(`### Questions`, ``, ...a.faq.flatMap((q) => [`**${q.q}**`, q.a, ``]));
  }
  return out.join("\n");
}

