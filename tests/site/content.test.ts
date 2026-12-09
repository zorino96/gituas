import { describe, expect, it } from "vitest";

import { CHROME } from "@/lib/site/chrome";
import { guideSlugs, guideFor } from "@/lib/site/content";
import compare1 from "@/lib/site/content/compare/ai-replies-vs-keyword-bots.json";
import factsJson from "@/lib/site/content/facts.json";
import feature1 from "@/lib/site/content/features/comment-auto-reply.json";
import feature2 from "@/lib/site/content/features/inbox-auto-reply.json";
import landingJson from "@/lib/site/content/landing.json";
import mcpJson from "@/lib/site/content/mcp.json";
import { SITE_LANGS, type SiteLang } from "@/lib/site/langs";
import { pricingFacts } from "@/lib/site/pricing";
import type { Guide, Landing } from "@/lib/site/types";

const landing = landingJson as unknown as Record<SiteLang, Landing>;
const guides = guideSlugs().map((slug) => ({ slug, en: guideFor("en", slug)!, ku: guideFor("ku", slug)!, ar: guideFor("ar", slug)! }));

/** All the visible text of a page's content, one string. */
const textOf = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) ? v.map(textOf).join("\n") : v && typeof v === "object" ? Object.values(v).map(textOf).join("\n") : "");

// The new pages' text is read raw (with its {tokens}), like the landing copy, so a price or count is never matched as a typed number.
const mcp = mcpJson as unknown as { hub: Record<SiteLang, unknown>; ui: Record<SiteLang, unknown>; platforms: Record<string, Record<SiteLang, unknown>> };
const facts = factsJson as unknown as Record<SiteLang, unknown>;
const features = [feature1, feature2, compare1] as unknown as ({ slug: string } & Record<SiteLang, unknown>)[];

const everything: { where: string; lang: SiteLang; text: string }[] = [
  ...SITE_LANGS.map((lang) => ({ where: `landing/${lang}`, lang, text: textOf(landing[lang]) })),
  ...guides.flatMap((g) => SITE_LANGS.map((lang) => ({ where: `${g.slug}/${lang}`, lang, text: textOf(g[lang]) }))),
  ...SITE_LANGS.map((lang) => ({ where: `mcp/hub/${lang}`, lang, text: textOf(mcp.hub[lang]) + textOf(mcp.ui[lang]) })),
  ...Object.entries(mcp.platforms).flatMap(([p, v]) => SITE_LANGS.map((lang) => ({ where: `mcp/${p}/${lang}`, lang, text: textOf(v[lang]) }))),
  ...SITE_LANGS.map((lang) => ({ where: `facts/${lang}`, lang, text: textOf(facts[lang]) })),
  ...features.flatMap((f) => SITE_LANGS.map((lang) => ({ where: `features/${f.slug}/${lang}`, lang, text: textOf(f[lang]) }))),
];

describe("website content", () => {
  it("has every language for the landing page and every guide, with the same slug and links", () => {
    for (const lang of SITE_LANGS) expect(landing[lang], lang).toBeTruthy();
    const slugs = guides.map((g) => g.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const g of guides) {
      for (const lang of SITE_LANGS) {
        expect(g[lang].slug, `${g.slug}/${lang}`).toBe(g.slug);
        expect(g[lang].related, `${g.slug}/${lang}`).toEqual(g.en.related);
        for (const r of g[lang].related) expect(slugs, `${g.slug}/${lang} related ${r}`).toContain(r);
        expect(g[lang].sections.length).toBeGreaterThanOrEqual(5);
        expect(g[lang].faq.length).toBeGreaterThanOrEqual(3);
        expect(g[lang].keyPoints.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("is complete: no empty field anywhere", () => {
    for (const { where, text } of everything) {
      expect(text.length, where).toBeGreaterThan(300);
      expect(text, where).not.toMatch(/undefined|null|TODO|lorem/i);
    }
    for (const lang of SITE_LANGS) {
      const l = landing[lang];
      expect(l.steps).toHaveLength(3);
      expect(l.features).toHaveLength(12);
      expect(l.audience).toHaveLength(4);
      expect(l.faq.length).toBeGreaterThanOrEqual(8);
      for (const v of [l.metaTitle, l.metaDescription, l.h1, l.lead, l.definition, l.market.title, l.pricing.title, l.pricing.intro, l.closing.title]) expect(v.trim().length, lang).toBeGreaterThan(5);
    }
  });

  it("keeps titles and descriptions inside what search results show: a title up to 64 characters, a description of 120 to 158", () => {
    const pairs: { where: string; title: string; description: string }[] = [];
    for (const lang of SITE_LANGS) {
      pairs.push({ where: `landing/${lang}`, title: landing[lang].metaTitle, description: landing[lang].metaDescription });
      for (const g of guides) pairs.push({ where: `${g.slug}/${lang}`, title: g[lang].metaTitle, description: g[lang].metaDescription });
      const c = CHROME[lang];
      pairs.push({ where: `about/${lang}`, title: c.about.metaTitle, description: c.about.metaDescription });
      pairs.push({ where: `connect-ai/${lang}`, title: c.connectAi.metaTitle, description: c.connectAi.metaDescription });
      pairs.push({ where: `guides-index/${lang}`, title: c.guides.metaTitle, description: c.guides.intro });
      pairs.push({ where: `pricing/${lang}`, title: c.pricing.metaTitle, description: c.pricing.metaDescription(pricingFacts()) });
      const hub = mcp.hub[lang] as { metaTitle: string; metaDescription: string };
      pairs.push({ where: `mcp/${lang}`, title: hub.metaTitle, description: hub.metaDescription });
      for (const [p, v] of Object.entries(mcp.platforms)) pairs.push({ where: `mcp/${p}/${lang}`, title: (v[lang] as typeof hub).metaTitle, description: (v[lang] as typeof hub).metaDescription });
      pairs.push({ where: `facts/${lang}`, title: (facts[lang] as typeof hub).metaTitle, description: (facts[lang] as typeof hub).metaDescription });
      for (const f of features) pairs.push({ where: `features/${f.slug}/${lang}`, title: (f[lang] as typeof hub).metaTitle, description: (f[lang] as typeof hub).metaDescription });
    }
    for (const p of pairs) {
      expect.soft(p.title.length, `${p.where} title`).toBeLessThanOrEqual(64);
      expect.soft(p.title.length, `${p.where} title`).toBeGreaterThan(10);
      expect.soft(p.description.length, `${p.where} description`).toBeGreaterThanOrEqual(120);
      expect.soft(p.description.length, `${p.where} description`).toBeLessThanOrEqual(158);
    }
  });

  it("uses each script as it should: no Kurdish-only letters in Arabic, no Arabic-only letters in Sorani", () => {
    // Quoted examples («نرخی چەندە؟»), hashtags and URLs may carry the other script on purpose.
    const bare = (t: string) => t.replace(/«[^»]*»/g, " ").replace(/#\S+/g, " ").replace(/\(([^)]*[ێۆڕڵە][^)]*)\)/g, " ");
    for (const { where, lang, text } of everything) {
      if (lang === "ar") expect(bare(text), where).not.toMatch(/[ێۆڕڵەۋ]/);
      if (lang === "ku") expect(bare(text), where).not.toMatch(/[يكى]/);
    }
  });

  /** The sentences of a text that do not deny what they mention ("results are not guaranteed" is fine). */
  const affirmed = (t: string) =>
    t
      .split(/(?<=[.!?])\s+|\n/)
      .filter((x) => !x.trim().endsWith("?") && !/\b(not|no|never|cannot|can't|doesn't|isn't|aren't|without)\b/i.test(x))
      .join("\n");

  it("makes no claims the product cannot back", () => {
    const banned = /\b(best|number one|#1|world.?class|revolutionary|game.?chang|guarantee[sd]?|unlimited|100%|risk.?free|testimonial|award|thousands of (shops|customers|users)|first (in|ever)|only (tool|app|platform))\b/i;
    for (const { where, lang, text } of everything.filter((e) => e.lang === "en")) {
      // "MCP Unlimited" is the name of a plan (a monthly cap that does not exist), not a claim about the product.
      expect(affirmed(text).replace(/MCP Unlimited/g, ""), where).not.toMatch(banned);
    }
  });

  it("states only the plan numbers the product really has", () => {
    // every figure of 1,000 or more written in the English text must be one of the product's own numbers
    const allowed = new Set(["1,000", "5,000", "15,000", "25,000", "59,000", "1,500", "2,000"]);
    for (const { where, lang, text } of everything.filter((e) => e.lang === "en")) {
      for (const m of text.match(/\d{1,3}(,\d{3})+/g) ?? []) expect(allowed.has(m), `${where}: ${m}`).toBe(true);
    }
  });

  it("names no price in Iraqi dinar anywhere: prices are in US dollars only", () => {
    const chrome = SITE_LANGS.map((lang) => ({ where: `chrome/${lang}`, lang, text: textOf(CHROME[lang].connectAi) + textOf(CHROME[lang].connectAi.faq(pricingFacts()))  }));
    for (const { where, text } of [...everything, ...chrome]) expect(text, where).not.toMatch(/IQD|Iraqi dinar|دینار|دينار/i);
  });


  it("promises WhatsApp automatic replies only with WhatsApp's 24-hour rule", () => {
    for (const { where, lang, text } of everything.filter((e) => e.lang === "en")) {
      for (const sentence of affirmed(text).split(/\r?\n/)) {
        if (/WhatsApp[^.]{0,60}(automatic|auto-?repl|answers? (automatically|for you))/i.test(sentence)) expect(sentence, where).toMatch(/24-hour/);
      }
    }
  });
});
