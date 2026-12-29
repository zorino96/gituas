// The Spanish and Portuguese pages as they will be published. coverage.ts is empty until the release, so this test
// lists the pages itself and checks each one: that it renders, links to nothing missing, names its translations, and
// claims nothing the product does not do in those languages.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ path: "/es" }));

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), usePathname: () => route.path }));

import * as about from "@/app/(site)/[lang]/about/page";
import * as connectAi from "@/app/(site)/[lang]/connect-ai/page";
import * as guide from "@/app/(site)/[lang]/guides/[slug]/page";
import * as guidesIndex from "@/app/(site)/[lang]/guides/page";
import { generateStaticParams as layoutParams } from "@/app/(site)/[lang]/layout";
import * as mcpPlatform from "@/app/(site)/[lang]/mcp/[platform]/page";
import * as mcpHub from "@/app/(site)/[lang]/mcp/page";
import * as home from "@/app/(site)/[lang]/page";
import * as pricing from "@/app/(site)/[lang]/pricing/page";
import { SiteFrame } from "@/app/(site)/_components/site-frame";
import sitemap from "@/app/sitemap";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { CHROME } from "@/lib/site/chrome";
import { guideSlugs, guideSlugsFor } from "@/lib/site/content";
import { LIVE_LANGS, pageLangs, PARTIAL_PAGES, PARTIAL_RELEASED } from "@/lib/site/coverage";
import { HREFLANG, PARTIAL_LANGS, SITE_LANGS, SITE_ORIGIN, SITE_PLATFORMS, siteUrl, type PartialLang, type PublicLang, type SitePath } from "@/lib/site/langs";
import { llmsTxt } from "@/lib/site/llms";
import { SITE_PAGES } from "@/lib/site/pages";

/** The pages of the release. A page that coverage.ts lists and this does not would go out unchecked: the first test fails. */
const PLANNED: SitePath[] = [
  "",
  "/pricing",
  "/mcp",
  ...SITE_PLATFORMS.map((p): SitePath => `/mcp/${p}`),
  "/connect-ai",
  "/guides",
  "/about",
  ...guideSlugsFor("es").map((s): SitePath => `/guides/${s}`),
];

// Publish them for this file only (each test file has its own copy of the modules).
for (const lang of PARTIAL_LANGS) for (const p of PLANNED) (PARTIAL_PAGES[lang] as Set<SitePath>).add(p);
for (const lang of PARTIAL_LANGS) if (!LIVE_LANGS.includes(lang)) (LIVE_LANGS as PublicLang[]).push(lang);

type Params = Record<string, string>;
type Route = { default: (p: never) => Promise<unknown>; generateMetadata: (p: never) => Promise<unknown>; generateStaticParams: () => Params[] };
type Meta = { title: { absolute: string }; description: string; alternates: { canonical: string; languages: Record<string, string> } };

function routeOf(path: SitePath): { page: Route; params: Params } {
  const [, a, b] = path.split("/");
  if (!a) return { page: home, params: {} };
  if (a === "mcp") return b ? { page: mcpPlatform, params: { platform: b } } : { page: mcpHub, params: {} };
  if (a === "guides") return b ? { page: guide, params: { slug: b } } : { page: guidesIndex, params: {} };
  const page = ({ pricing, about, "connect-ai": connectAi } as Record<string, Route>)[a];
  if (!page) throw new Error(`no page file is known for ${path}`);
  return { page, params: {} };
}

const html = (v: unknown) => renderToStaticMarkup(v as Parameters<typeof renderToStaticMarkup>[0]);
const props = (lang: PublicLang, params: Params) => ({ params: Promise.resolve({ lang, ...params }) }) as never;

type Rendered = { lang: PartialLang; path: SitePath; meta: Meta; body: string; all: string };
const cache = new Map<string, Promise<Rendered>>();

/** One page inside its header and footer: `all` is the whole markup with the structured data, `body` without it. */
function render(lang: PartialLang, path: SitePath): Promise<Rendered> {
  const key = `${lang}${path}`;
  let r = cache.get(key);
  if (!r) {
    r = (async () => {
      const { page, params } = routeOf(path);
      const meta = (await page.generateMetadata(props(lang, params))) as Meta;
      const inner = html(await page.default(props(lang, params)));
      route.path = `/${lang}${path}`;
      const all = html(createElement(SiteFrame, { lang, children: "PAGE" })).replace("PAGE", () => inner);
      return { lang, path, meta, all, body: all.replace(/<script[\s\S]*?<\/script>/g, " ") };
    })();
    cache.set(key, r);
  }
  return r;
}

async function every(): Promise<Rendered[]> {
  const out: Rendered[] = [];
  for (const lang of PARTIAL_LANGS) for (const path of PLANNED) out.push(await render(lang, path));
  return out;
}

const SWITCH = /<nav class="site-langs"[\s\S]*?<\/nav>/;
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** What a visitor reads, without the language switch (it names each language in its own script). */
const textOf = (body: string) => unescape(body.replace(SWITCH, " ").replace(/<\/(p|h\d|li|td|th|summary|div|a)>/g, ". ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

const REGISTERED = new Set<string>([...SITE_PAGES.map((p) => p.path), ...guideSlugs().map((s) => `/guides/${s}`)]);
/** Does this address of the website open a page? Partial languages only have the planned ones. */
const opens = (lang: string, path: string) => ((SITE_LANGS as readonly string[]).includes(lang) ? REGISTERED.has(path) : (PLANNED as string[]).includes(path));
/** Addresses outside the language folders that a Spanish or Portuguese page may link to. */
const ROOT_LINKS = /^\/(login\?next=\/app|login\?lang=en|signup\?next=\/app&lang=en|privacy|terms|data-deletion|llms\.txt)$/;

describe("the Spanish and Portuguese pages as they will be published", () => {
  it("publishes no page that is not checked here", () => {
    for (const lang of PARTIAL_LANGS) {
      expect([...PARTIAL_PAGES[lang]].sort(), lang).toEqual([...PLANNED].sort());
      expect(guideSlugsFor(lang), lang).toEqual(guideSlugsFor("es"));
    }
    expect(guideSlugsFor("es").length).toBeGreaterThanOrEqual(5);
  });

  it("builds exactly those addresses", () => {
    const built: string[] = [];
    const routes: [Route, (p: Params) => string][] = [
      [home, () => ""],
      [pricing, () => "/pricing"],
      [mcpHub, () => "/mcp"],
      [mcpPlatform, (p) => `/mcp/${p.platform}`],
      [connectAi, () => "/connect-ai"],
      [guidesIndex, () => "/guides"],
      [guide, (p) => `/guides/${p.slug}`],
      [about, () => "/about"],
    ];
    for (const [page, path] of routes) for (const p of page.generateStaticParams()) if ((PARTIAL_LANGS as readonly string[]).includes(p.lang)) built.push(`${p.lang}${path(p)}`);
    expect(built.sort()).toEqual(PARTIAL_LANGS.flatMap((l) => PLANNED.map((p) => `${l}${p}`)).sort());
    expect(layoutParams().map((p) => p.lang)).toEqual(["en", "ku", "ar", "es", "pt"]);
  });

  it("renders each one with no leftover token, no dinar amount and no other script", async () => {
    for (const r of await every()) {
      const at = `${r.lang}${r.path}`;
      const text = textOf(r.body);
      const said = `${text} ${r.meta.title.absolute} ${r.meta.description}`;
      expect(text.length, at).toBeGreaterThan(800);
      expect(said, at).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}|undefined|NaN|\[object/);
      expect(said, at).not.toMatch(/(\d[\d.,]*\s*(IQD|dinar))|(IQD\s*\d)|\b1[.,]?530\b/i);
      // Arabic script here would be a Kurdish or Arabic fallback. The brand also writes its name that way.
      expect(said.replace(/گیتواس|جيتواس/g, "").match(/.{0,40}[\u0600-\u06FF].{0,40}/)?.[0], at).toBeUndefined();
    }
  });

  it("links only to pages that exist, in its own language except in the language switch", async () => {
    for (const r of await every()) {
      const at = `${r.lang}${r.path}`;
      const bad: string[] = [];
      const switcher = r.body.match(SWITCH)?.[0] ?? "";
      const links = (markup: string) => [...markup.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g)].map((m) => unescape(m[1]).replace(SITE_ORIGIN, ""));
      for (const [markup, inSwitch] of [[switcher, true], [r.body.replace(SWITCH, " "), false]] as const) {
        for (const href of links(markup)) {
          if (!href.startsWith("/")) continue;
          const bare = href.split("#")[0];
          const own = bare.match(/^\/(en|ku|ar|es|pt)(\/[^?]*)?$/);
          if (own ? !opens(own[1], own[2] ?? "") || (!inSwitch && own[1] !== r.lang) : !ROOT_LINKS.test(bare)) bad.push(href);
        }
      }
      // The structured data names addresses too.
      for (const m of r.all.matchAll(/https:\/\/gituas\.com\/(en|ku|ar|es|pt)(?![A-Za-z0-9-])(\/[^"#?\\<\s]*)?/g)) if (!opens(m[1], m[2] ?? "")) bad.push(m[0]);
      expect([...new Set(bad)], at).toEqual([]);
      expect(links(switcher).length, `${at} switch`).toBe(5);
    }
  });

  it("names the same translations from both sides, with its own canonical address", async () => {
    for (const path of PLANNED) {
      const langs = pageLangs(path);
      expect(langs, path).toEqual(["en", "ku", "ar", "es", "pt"]);
      const want = { ...Object.fromEntries(langs.map((l) => [HREFLANG[l], siteUrl(l, path)])), "x-default": siteUrl("en", path) };
      for (const lang of langs) {
        const { page, params } = routeOf(path);
        const meta = (await page.generateMetadata(props(lang, params))) as Meta;
        expect(meta.alternates.canonical, `${lang}${path}`).toBe(siteUrl(lang, path));
        expect(meta.alternates.languages, `${lang}${path}`).toEqual(want);
      }
    }
  });

  it("keeps titles and descriptions to the length search results show", async () => {
    for (const r of await every()) {
      const at = `${r.lang}${r.path}`;
      expect.soft(r.meta.title.absolute.length, `${at} title`).toBeGreaterThan(10);
      expect.soft(r.meta.title.absolute.length, `${at} title`).toBeLessThanOrEqual(64);
      expect.soft(r.meta.description.length, `${at} description`).toBeGreaterThanOrEqual(120);
      expect.soft(r.meta.description.length, `${at} description`).toBeLessThanOrEqual(158);
    }
  });

  it("says once, where one decides to sign up, that the app is in English", async () => {
    for (const lang of PARTIAL_LANGS) {
      const note = CHROME[lang].appNote!;
      expect(note.length, lang).toBeGreaterThan(40);
      for (const path of ["", "/pricing", "/connect-ai"] as SitePath[]) {
        expect(textOf((await render(lang, path)).body).split(note).length - 1, `${lang}${path}`).toBe(1);
      }
    }
  });

  it("lets no English sentence of the connect box through", async () => {
    const en = mcpWords("en").connect;
    // The first three words of every sentence of the English word file, and the labels that stand alone.
    const sentences = [en.title, en.hint, en.keyNote, ...Object.values(en).flatMap((v) => (typeof v === "object" ? [v.steps] : []))];
    const starts = sentences.flatMap((s) => s.split(/(?<=[.;])\s+/)).map((s) => s.replace(/^\d\.\s*/, "").split(" ")).filter((w) => w.length >= 3).map((w) => w.slice(0, 3).join(" "));
    const labels = [en.copy, en.copied, en.open, en.claude.name, en.other.name];
    expect(starts.length).toBeGreaterThan(20);
    for (const r of await every()) {
      const at = `${r.lang}${r.path}`;
      const text = textOf(r.body);
      expect(starts.filter((s) => text.includes(s)), at).toEqual([]);
      expect(labels.filter((l) => unescape(r.body).includes(`>${l}<`)), at).toEqual([]);
    }
  });

  it("offers no AI voice or AI video in Spanish or Portuguese, and none of the words we do not claim", async () => {
    const voiceOrVideo = /\bvoz (de|con) IA\b|\bvoces (de|con) IA\b|\bvozes? (de|com) IA\b|narración|narração|v[ií]deos? (\S+ )?(de|con|com) IA/i;
    const ours = /\b(en|em) (español|português)\b/i;
    const no = /(^|[^\p{L}])(no|não|nem|ni|todavía|aún|ainda)([^\p{L}]|$)/iu;
    const banned = /24 ?\/ ?7|emplead[oa] (de )?IA|funcionári[oa] (de )?IA|más barat|mais barat|siempre (te )?(pide|pregunta)|sempre (pede|pergunta)/i;
    for (const r of await every()) {
      const at = `${r.lang}${r.path}`;
      const said = `${textOf(r.body)} ${r.meta.description}`;
      expect(said.split(/(?<=[.!?])\s+/).filter((s) => voiceOrVideo.test(s) && ours.test(s) && !no.test(s)), at).toEqual([]);
      expect(said.match(banned)?.[0], at).toBeUndefined();
    }
  });

  it("puts each address in the sitemap once, dated no earlier than the release, and no other", async () => {
    const map = await sitemap();
    const byUrl = new Map(map.map((e) => [e.url, e]));
    expect(byUrl.size).toBe(map.length);
    for (const path of REGISTERED as Set<SitePath>) {
      const langs = pageLangs(path);
      for (const lang of SITE_LANGS) expect(byUrl.has(siteUrl(lang, path)), `${lang}${path}`).toBe(true);
      for (const lang of PARTIAL_LANGS) {
        const e = byUrl.get(siteUrl(lang, path));
        expect(!!e, `${lang}${path}`).toBe(PLANNED.includes(path));
        if (!e) continue;
        expect(String(e.lastModified) >= PARTIAL_RELEASED[lang], `${lang}${path} ${e.lastModified}`).toBe(true);
        expect(e.alternates!.languages).toEqual({ ...Object.fromEntries(langs.map((l) => [HREFLANG[l], siteUrl(l, path)])), "x-default": siteUrl("en", path) });
      }
    }
    const partial = map.filter((e) => /^https:\/\/gituas\.com\/(es|pt)(\/|$)/.test(e.url));
    expect(partial.length).toBe(PLANNED.length * PARTIAL_LANGS.length);
  });

  it("lists in llms.txt only addresses that open", () => {
    const found = [...llmsTxt().matchAll(/https:\/\/gituas\.com\/(es|pt)(?![A-Za-z0-9-])(\/[^)#?\s]*)?/g)];
    for (const m of found) expect(opens(m[1], (m[2] ?? "").replace(/[.,:]$/, "")), m[0]).toBe(true);
    for (const lang of PARTIAL_LANGS) expect(found.some((m) => m[1] === lang), lang).toBe(true);
  });
});
