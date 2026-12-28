// Owner decision 2026-12-12: people outside Iraq can use Gituas. The public site says so (landing, facts, an "Outside Iraq" section
// that points to /mcp), six narrow guides explain the jobs, and the privacy policy names the hosts that really run Gituas.

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import PrivacyEn from "@/app/(legal)/privacy/page";
import { LandingView } from "@/app/(site)/_components/views";
import { aeoFor } from "@/lib/site/aeo";
import { factsFor, guideFor, guideSlugs, landingFor } from "@/lib/site/content";
import { SITE_LANGS, siteUrl } from "@/lib/site/langs";
import { pricingFacts } from "@/lib/site/pricing";

const NEW_GUIDES = [
  "reply-to-instagram-comments-with-claude",
  "answer-facebook-page-comments-with-claude",
  "upload-to-youtube-from-claude",
  "schedule-instagram-facebook-posts-from-claude",
  "send-whatsapp-messages-from-claude",
  "kurdish-arabic-sellers-in-europe",
];

const text = (v: unknown): string => JSON.stringify(v);
const NOT_A_FIT = /not a fit for selling outside Iraq|ناگونجێت|ناشێت|لا يناسب (Gituas )?البيع خارج العراق|ولا يناسب Gituas البيع خارج/;

describe("the website no longer says that Gituas is not for sellers outside Iraq", () => {
  it("has no such sentence on the landing page, the facts page or the answer-engine copy, in any language", () => {
    for (const lang of SITE_LANGS) {
      expect(text(landingFor(lang)), `landing/${lang}`).not.toMatch(NOT_A_FIT);
      expect(text(factsFor(lang, 70)), `facts/${lang}`).not.toMatch(NOT_A_FIT);
      expect(text(aeoFor(lang, "home")), `aeo home/${lang}`).not.toMatch(NOT_A_FIT);
    }
  });

  it("says what works anywhere and what stays local: Sorani, Badini, Arabic and English replies, a shop's own currency, Wayl", () => {
    const en = landingFor("en");
    const section = text(en.outside);
    expect(section).toContain("Sorani, Badini, Arabic and English");
    expect(section).toMatch(/currencies such as euros, pounds/);
    expect(section).toContain("Wayl");
    expect(section).toContain("https://gituas.com/mcp");
    expect(text(en.faq)).toContain("Which countries does Gituas work in?");
  });

  it("has a section on working in any country with three steps in every language, and links it to /mcp", () => {
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      expect(l.outside.steps, lang).toHaveLength(3);
      expect(l.outside.paragraphs.length, lang).toBeGreaterThanOrEqual(2);
      expect(l.outside.steps[0].body, lang).toContain("https://gituas.com/mcp");
      const html = renderToStaticMarkup(createElement(LandingView, { lang, landing: l, facts: pricingFacts() }));
      expect(html, lang).toContain(`aria-labelledby="outside"`);
      expect(html, lang).toContain(`href="/${lang}/mcp"`);
    }
  });

  // Owner decision 2026-12-15: the aim is the whole world, so the site no longer presents Gituas as a tool for one region.
  // Kept on purpose: the guides about that market itself, about Kurdish and Arabic speakers in Europe, and dated facts inside three guides.
  const REGION = / in (Iraqi )?Kurdistan|Kurdistan and Iraq|کوردستان و عێراق|كردستان والعراق/;
  it("does not say that Gituas is for Kurdistan and Iraq, in any language", () => {
    for (const lang of SITE_LANGS) {
      expect(text(landingFor(lang)), `landing/${lang}`).not.toMatch(REGION);
      expect(text(factsFor(lang, 70)), `facts/${lang}`).not.toMatch(REGION);
      for (const key of ["home", "facts", "about", "compare/gituas-vs-manychat"] as const) expect(text(aeoFor(lang, key)), `aeo ${key}/${lang}`).not.toMatch(REGION);
    }
    for (const file of ["src/lib/site/chrome.ts", "src/lib/site/seo.ts", "src/lib/site/llms.ts", "src/app/layout.tsx", "src/app/manifest.ts", "src/app/opengraph-image.alt.txt", "scripts/render-og.mts"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(REGION);
    }
  });
});

describe("the six narrow guides", () => {
  it("exist in all three languages and are registered (so the sitemap, llms.txt and hreflang follow)", () => {
    for (const slug of NEW_GUIDES) {
      expect(guideSlugs(), slug).toContain(slug);
      for (const lang of SITE_LANGS) {
        const g = guideFor(lang, slug)!;
        expect(g.sections.length, `${lang}/${slug}`).toBeGreaterThanOrEqual(5);
        expect(g.steps?.length ?? 0, `${lang}/${slug}`).toBeGreaterThanOrEqual(3);
        expect(text(g), `${lang}/${slug}`).toContain("https://gituas.com/mcp");
      }
    }
    expect(siteUrl("en", `/guides/${NEW_GUIDES[0]}`)).toBe(`https://gituas.com/en/guides/${NEW_GUIDES[0]}`);
  });

  it("keeps the facts of the tool texts: the 24-hour window, 7 days for a private reply, 10 minutes to 30 days, Baghdad time", () => {
    const en = (slug: string) => text(guideFor("en", slug));
    expect(en("send-whatsapp-messages-from-claude")).toMatch(/24 hours of the customer's last message/);
    expect(en("send-whatsapp-messages-from-claude")).toMatch(/no bulk send/i);
    expect(en("reply-to-instagram-comments-with-claude")).toMatch(/within 7 days/);
    expect(en("answer-facebook-page-comments-with-claude")).toMatch(/within 7 days/);
    expect(en("schedule-instagram-facebook-posts-from-claude")).toMatch(/10 minutes to 30 days/);
    expect(en("schedule-instagram-facebook-posts-from-claude")).toMatch(/Baghdad time \(UTC\+3\)/);
  });

  it("says that a YouTube upload can be given a later time, from the connector, the app or a scheduled task, and names YouTube's rule on mass-produced content", () => {
    const yt = text(guideFor("en", "upload-to-youtube-from-claude"));
    expect(yt).toMatch(/from 10 minutes to 30 days ahead/);
    expect(yt).not.toMatch(/connector does not schedule/);
    expect(yt).toMatch(/Schedule it in the Gituas app/);
    expect(yt).toMatch(/scheduled task/);
    expect(yt).toMatch(/mass-produced/);
    expect(yt).not.toMatch(/passive income|make money while|earn \$/i);
  });

  it("never claims that payment with foreign cards was tested, and says so plainly in the Europe guide", () => {
    for (const lang of SITE_LANGS) {
      const eu = text(guideFor(lang, "kurdish-arabic-sellers-in-europe"));
      expect(eu, lang).toMatch(/hello@gituas\.com/);
    }
    const en = text(guideFor("en", "kurdish-arabic-sellers-in-europe"));
    expect(en).toMatch(/not tested paying with a card issued outside Iraq/);
    for (const slug of NEW_GUIDES) expect(text(guideFor("en", slug)), slug).not.toMatch(/foreign cards? (work|are tested)|tested with (foreign|European) cards/i);
  });
});

describe("the privacy policy names the hosts that really run Gituas", () => {
  const bodies = {
    en: async () => renderToStaticMarkup(createElement(PrivacyEn)),
    ku: async () => renderToStaticMarkup(createElement((await import("@/app/(legal)/i18n/privacy.ku")).default)),
    ar: async () => renderToStaticMarkup(createElement((await import("@/app/(legal)/i18n/privacy.ar")).default)),
  };

  for (const lang of SITE_LANGS) {
    it(`${lang}: Railway, Supabase (us-east-1) and Cloudflare R2; no Vercel hosting, no Vercel Blob, no European Union storage`, async () => {
      const html = await bodies[lang]();
      expect(html).toContain("Railway");
      expect(html).toContain("Supabase");
      expect(html).toContain("us-east-1");
      expect(html).toContain("Cloudflare R2");
      expect(html).not.toContain("Vercel Blob");
      expect(html).not.toMatch(/the United States and the European Union|الولايات المتحدة والاتحاد الأوروبي|ویلایەتە یەکگرتووەکان و یەکێتیی/);
    });

    it(`${lang}: describes the rough region, the time zone and the first-party sign-up source cookie of at most 30 days`, async () => {
      const html = await bodies[lang]();
      expect(html).toMatch(/30/);
      expect(html).toMatch(/time zone|المنطقة الزمنية|ناوچەی کات/);
      expect(html).toMatch(/first-party/);
    });
  }

  it("keeps the English original's date in step with the translations", async () => {
    expect(await bodies.en()).toContain("December 26, 2026");
    expect(await bodies.ku()).toContain("26ی کانوونی یەکەمی 2026");
    expect(await bodies.ar()).toContain("26 كانون الأول 2026");
  });
});

describe("the homepage states the guardrail as a feature and frames Gituas worldwide (audit S4)", () => {
  it("has none of the defensive phrases on the landing page or the answer-engine home copy, in any language", () => {
    for (const lang of SITE_LANGS) {
      const t = text(landingFor(lang)) + text(aeoFor(lang, "home"));
      expect(t, lang).not.toMatch(/repeats it|mishear|Kurdistan and Iraq|Paying in Iraq|fair-use|دووبارەی دەکاتەوە|يكرره|سنووری بەکارهێنانی ئاسایی|الاستخدام العادل/);
    }
  });

  it("shows a trust line linked to the no-invented-prices guide, and a 'wrong price' question, in every language", () => {
    for (const lang of SITE_LANGS) {
      const l = landingFor(lang);
      const html = renderToStaticMarkup(createElement(LandingView, { lang, landing: l, facts: pricingFacts() }));
      expect(html, lang).toContain(`href="/${lang}/guides/ai-replies-without-inventing-prices"`);
      expect(l.faq.length, lang).toBe(landingFor("en").faq.length);
    }
    expect(landingFor("en").faq.map((f) => f.q)).toContain("Can Gituas give a wrong price?");
  });

  it("names the free MCP reads as a number, not as a fair-use limit", () => {
    const f = pricingFacts();
    const reads = f.mcp.find((r) => r.plan === "FREE")?.readsPerDay;
    expect(reads).toBeGreaterThan(0);
    for (const lang of SITE_LANGS) expect(landingFor(lang).pricing.intro, lang).not.toContain("{mcp");
  });

  it("serves the whole world in the organisation's structured data", async () => {
    vi.resetModules();
    const { organization } = await import("@/lib/site/seo");
    expect((organization() as { areaServed: unknown }).areaServed).toEqual({ "@type": "Place", name: "Worldwide" });
  });
});
