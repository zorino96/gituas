import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import AboutPage from "@/app/(site)/[lang]/about/page";
import AnswerPageRoute from "@/app/(site)/[lang]/answers/[slug]/page";
import ConnectAiPage from "@/app/(site)/[lang]/connect-ai/page";
import FactsPage from "@/app/(site)/[lang]/facts/page";
import ComparePage from "@/app/(site)/[lang]/compare/[slug]/page";
import FeaturePageRoute from "@/app/(site)/[lang]/features/[slug]/page";
import McpHubPage from "@/app/(site)/[lang]/mcp/page";
import McpPlatformPage from "@/app/(site)/[lang]/mcp/[platform]/page";
import GuidePage from "@/app/(site)/[lang]/guides/[slug]/page";
import SiteHome from "@/app/(site)/[lang]/page";
import PricingPage from "@/app/(site)/[lang]/pricing/page";
import { GuidesIndexView, LandingView } from "@/app/(site)/_components/views";
import { PLATFORM_GUIDES } from "@/app/(site)/_components/mcp-views";
import { publicTools } from "@/lib/mcp/catalog";
import { answerSlugs, compareFor, compareSlugs, featureFor, featureSlugs, guideSlugs, guidesFor, landingFor, mcpPlatformFor } from "@/lib/site/content";
import factsJson from "@/lib/site/content/facts.json";
import mcpJson from "@/lib/site/content/mcp.json";
import { SITE_PLATFORMS, SITE_LANGS, type SiteLang } from "@/lib/site/langs";
import { SITE_PAGES } from "@/lib/site/pages";
import { pricingFacts } from "@/lib/site/pricing";

const html = (v: unknown) => renderToStaticMarkup(v as Parameters<typeof renderToStaticMarkup>[0]);
const p = <T extends object>(o: T) => ({ params: Promise.resolve(o) });

const wordsOf = (v: unknown): number => (typeof v === "string" ? v.split(/\s+/).filter(Boolean).length : Array.isArray(v) ? v.reduce((n: number, x) => n + wordsOf(x), 0) : v && typeof v === "object" ? Object.values(v).reduce((n: number, x) => n + wordsOf(x), 0) : 0);

/** Every page this test renders, by language, as [path, html]. */
async function renderAll(lang: SiteLang): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  out["/connect-ai"] = html(await ConnectAiPage(p({ lang })));
  out["/mcp"] = html(await McpHubPage(p({ lang })));
  out["/facts"] = html(await FactsPage(p({ lang })));
  for (const platform of SITE_PLATFORMS) out[`/mcp/${platform}`] = html(await McpPlatformPage(p({ lang, platform })));
  for (const slug of featureSlugs()) out[`/features/${slug}`] = html(await FeaturePageRoute(p({ lang, slug })));
  for (const slug of compareSlugs()) out[`/compare/${slug}`] = html(await ComparePage(p({ lang, slug })));
  for (const slug of guideSlugs()) out[`/guides/${slug}`] = html(await GuidePage(p({ lang, slug })));
  for (const slug of answerSlugs()) out[`/answers/${slug}`] = html(await AnswerPageRoute(p({ lang, slug })));
  out["/pricing"] = html(await PricingPage(p({ lang })));
  out["/about"] = html(await AboutPage(p({ lang })));
  out[""] = html(await SiteHome(p({ lang })));
  out["/guides"] = html(GuidesIndexView({ lang }));
  return out;
}

describe("MCP, facts and feature pages", () => {
  it("gives every platform page at least 350 words in each language, and the same sections everywhere", () => {
    const platforms = (mcpJson as unknown as { platforms: Record<string, Record<SiteLang, Record<string, unknown>>> }).platforms;
    expect(Object.keys(platforms).sort()).toEqual([...SITE_PLATFORMS].sort());
    for (const platform of SITE_PLATFORMS) {
      for (const lang of SITE_LANGS) {
        const page = platforms[platform][lang];
        expect(wordsOf(page), `${platform}/${lang}`).toBeGreaterThanOrEqual(350);
        expect(Object.keys(page).sort(), `${platform}/${lang} keys`).toEqual(Object.keys(platforms[platform].en).sort());
        for (const k of ["asks", "limits", "steps", "faq"]) expect((page[k] as unknown[]).length, `${platform}/${lang}/${k}`).toBe((platforms[platform].en[k] as unknown[]).length);
      }
    }
  });

  it("gives the facts and feature pages the same shape in all three languages", () => {
    const facts = factsJson as unknown as Record<SiteLang, { sections: { rows: unknown[] }[]; faq: unknown[] }>;
    for (const lang of SITE_LANGS) {
      expect(facts[lang].sections.map((s) => s.rows.length), lang).toEqual(facts.en.sections.map((s) => s.rows.length));
      expect(facts[lang].faq.length, lang).toBe(facts.en.faq.length);
      expect(wordsOf(facts[lang]), `facts/${lang}`).toBeGreaterThanOrEqual(600);
      for (const slug of featureSlugs()) {
        const f = featureFor(lang, slug)!;
        const en = featureFor("en", slug)!;
        expect(f.steps.length, `${slug}/${lang}`).toBe(en.steps.length);
        expect(f.faq.length, `${slug}/${lang}`).toBe(en.faq.length);
        expect(f.wontDo.length, `${slug}/${lang}`).toBe(en.wontDo.length);
        expect(wordsOf(f), `${slug}/${lang}`).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("lists every tool of a platform on that platform's page and on no other platform's page", async () => {
    const tools = publicTools();
    for (const lang of SITE_LANGS) {
      const pages = Object.fromEntries(await Promise.all(SITE_PLATFORMS.map(async (platform) => [platform, html(await McpPlatformPage(p({ lang, platform })))] as const)));
      for (const t of tools.filter((x) => x.platform !== "general")) {
        for (const platform of SITE_PLATFORMS) {
          const has = pages[platform].includes(`>${t.name}</code>`);
          expect(has, `${lang}: ${t.name} on ${platform}`).toBe(t.platform === platform);
        }
      }
    }
  });

  it("lists the cross-platform tools on the hub page and every tool on the connect page", async () => {
    const tools = publicTools();
    for (const lang of SITE_LANGS) {
      const hub = html(await McpHubPage(p({ lang })));
      for (const t of tools.filter((x) => x.platform === "general")) expect(hub, `${lang}: ${t.name}`).toContain(`>${t.name}</code>`);
      const connect = html(await ConnectAiPage(p({ lang })));
      for (const t of tools) expect(connect, `${lang}: ${t.name}`).toContain(`>${t.name}</code>`);
    }
  });

  it("has no leftover token, no undefined and no dinar price on any new page, and shows prices in dollars", async () => {
    for (const lang of SITE_LANGS) {
      const pages = await renderAll(lang);
      for (const [path, body] of Object.entries(pages)) {
        const text = body.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");
        expect(text, `${lang}${path}`).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}|undefined|NaN/);
        expect(text, `${lang}${path}`).not.toMatch(/(\d[\d,.٠-٩٫]*\s*(IQD|Iraqi dinar|dinar|دینار|دينار))|((IQD|دینار|دينار)\s*[\d٠-٩])|1530|١٥٣٠/i);
      }
      expect(pages["/facts"], lang).toMatch(lang === "en" ? /\$\d/ : lang === "ku" ? /دۆلار/ : /دولار/);
    }
  });

  it("states the counts it quotes from the catalog, not from a typed number", async () => {
    const n = publicTools().length;
    const en = html(await FactsPage(p({ lang: "en" })));
    expect(en).toContain(`${n} tools`);
    expect(html(await McpPlatformPage(p({ lang: "en", platform: "whatsapp" })))).toContain(`${publicTools().filter((t) => t.platform === "whatsapp").length} tools for WhatsApp`);
  });

  it("keeps the comparison page complete in all three languages", () => {
    for (const lang of SITE_LANGS) {
      for (const slug of compareSlugs()) {
        const c = compareFor(lang, slug)!;
        const en = compareFor("en", slug)!;
        expect(c.rows.length, `${slug}/${lang}`).toBe(en.rows.length);
        expect(c.whenBot.length, `${slug}/${lang}`).toBe(en.whenBot.length);
        expect(c.faq.length, `${slug}/${lang}`).toBe(en.faq.length);
        expect(wordsOf(c), `${slug}/${lang}`).toBeGreaterThanOrEqual(450);
      }
    }
  });

  it("registers every new page, with a route file behind each registered address", () => {
    const paths = SITE_PAGES.map((x) => x.path);
    for (const needed of ["/mcp", "/facts", "/connect-ai", ...SITE_PLATFORMS.map((x) => `/mcp/${x}`), ...featureSlugs().map((s) => `/features/${s}`), ...compareSlugs().map((s) => `/compare/${s}`), ...answerSlugs().map((s) => `/answers/${s}`)]) expect(paths, needed).toContain(needed);
    expect(new Set(paths).size).toBe(paths.length);
    const route = (path: string) => {
      const segs = path.split("/").filter(Boolean);
      const dir = "src/app/(site)/[lang]";
      if (segs.length === 0) return existsSync(`${dir}/page.tsx`);
      if (existsSync(`${dir}/${segs.join("/")}/page.tsx`)) return true;
      return segs.length === 2 && existsSync(`${dir}/${segs[0]}/[${segs[0] === "mcp" ? "platform" : "slug"}]/page.tsx`);
    };
    for (const x of SITE_PAGES) expect(route(x.path), x.path).toBe(true);
  });

  it("links every page to registered pages only, and every new page is linked from another page", async () => {
    const valid = new Set<string>([...SITE_PAGES.map((x) => x.path), ...guideSlugs().map((s) => `/guides/${s}`), "/privacy", "/terms", "/data-deletion"]);
    for (const lang of SITE_LANGS) {
      const pages = await renderAll(lang);
      const inbound = new Map<string, Set<string>>();
      for (const [from, body] of Object.entries(pages)) {
        for (const m of body.matchAll(/href="(\/[^"#]*)"/g)) {
          const href = m[1];
          const own = href.match(/^\/(en|ku|ar)(\/.*)?$/);
          if (!own) continue;
          expect(own[1], `${lang}${from} links to another language: ${href}`).toBe(lang);
          const path = own[2] ?? "";
          expect(valid.has(path), `${lang}${from} links to unregistered ${href}`).toBe(true);
          if (path !== from) inbound.set(path, (inbound.get(path) ?? new Set()).add(from));
        }
      }
      for (const x of SITE_PAGES.filter((y) => /^\/(mcp|facts|features|compare|connect-ai|answers)/.test(y.path))) expect(inbound.get(x.path)?.size ?? 0, `${lang}${x.path} has no inbound link`).toBeGreaterThan(0);
      for (const g of guideSlugs()) expect(inbound.get(`/guides/${g}`)?.size ?? 0, `${lang}/guides/${g}`).toBeGreaterThan(0);
    }
  });

  it("links each platform page to guides that exist", () => {
    const slugs = guideSlugs();
    for (const [where, list] of Object.entries(PLATFORM_GUIDES)) for (const s of list) expect(slugs, where).toContain(s);
    for (const lang of SITE_LANGS) {
      for (const platform of SITE_PLATFORMS) expect(mcpPlatformFor(lang, platform).faq.length).toBeGreaterThanOrEqual(4);
      expect(guidesFor(lang).length).toBe(slugs.length);
    }
  });

  it("writes valid structured data on every new page: a web page, breadcrumbs and an FAQ, with unique ids", async () => {
    for (const lang of SITE_LANGS) {
      const pages = await renderAll(lang);
      for (const path of ["/connect-ai", "/mcp", "/facts", ...SITE_PLATFORMS.map((x) => `/mcp/${x}`), ...featureSlugs().map((s) => `/features/${s}`), ...compareSlugs().map((s) => `/compare/${s}`), ...answerSlugs().map((s) => `/answers/${s}`)]) {
        const m = pages[path].match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        expect(m, `${lang}${path}`).toBeTruthy();
        const g = JSON.parse(m![1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'")) as { "@graph": { "@type": string; "@id"?: string }[] };
        const types = g["@graph"].map((n) => n["@type"]);
        for (const t of ["WebPage", "BreadcrumbList", "FAQPage"]) expect(types, `${lang}${path}`).toContain(t);
        if (path.startsWith("/mcp") || path.startsWith("/features") || path === "/connect-ai") expect(types, `${lang}${path}`).toContain("HowTo");
        const ids = g["@graph"].map((n) => n["@id"]).filter(Boolean);
        expect(new Set(ids).size, `${lang}${path} ids`).toBe(ids.length);
      }
    }
  });

  it("gives the answer pages their own definition, answer, blocks and anchors, and the FAQ questions an anchor each", async () => {
    for (const lang of SITE_LANGS) {
      const pages = await renderAll(lang);
      for (const slug of answerSlugs()) {
        const body = pages[`/answers/${slug}`];
        expect(body, `${lang}/${slug}`).toContain('class="site-answer"');
        expect(body.match(/<h1>/g)?.length, `${lang}/${slug} h1`).toBe(1);
      }
      for (const [path, body] of Object.entries(pages)) {
        const ids = [...body.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
        expect(new Set(ids).size, `${lang}${path} duplicate ids: ${ids.filter((x, i) => ids.indexOf(x) !== i).join(" ")}`).toBe(ids.length);
        for (const m of body.matchAll(/<h3 id="(faq-\d+)">/g)) expect(m[1]).toMatch(/^faq-[1-9]\d*$/);
      }
    }
  });

  it("only names speakable parts that exist in the page's own HTML", async () => {
    for (const lang of SITE_LANGS) {
      const pages = await renderAll(lang);
      for (const [path, body] of Object.entries(pages)) {
        const ld = body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        if (!ld) continue;
        const nodes = (JSON.parse(ld[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'")) as { "@graph": { "@type": string; speakable?: { "@type": string; cssSelector: string[] } }[] })["@graph"];
        for (const n of nodes) {
          if (!n.speakable) continue;
          expect(n.speakable["@type"]).toBe("SpeakableSpecification");
          expect(n.speakable.cssSelector.length, `${lang}${path}`).toBeGreaterThan(0);
          for (const sel of n.speakable.cssSelector) {
            const cls = sel.replace(/^\./, "");
            expect(new RegExp(`class="([^"]* )?${cls}( [^"]*)?"`).test(body), `${lang}${path}: ${sel} is not in the page`).toBe(true);
          }
        }
      }
    }
  });
});
