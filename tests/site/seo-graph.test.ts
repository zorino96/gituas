import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import AboutPage from "@/app/(site)/[lang]/about/page";
import AnswerPageRoute from "@/app/(site)/[lang]/answers/[slug]/page";
import ComparePage from "@/app/(site)/[lang]/compare/[slug]/page";
import ConnectAiPage from "@/app/(site)/[lang]/connect-ai/page";
import FactsPage from "@/app/(site)/[lang]/facts/page";
import FeaturePageRoute from "@/app/(site)/[lang]/features/[slug]/page";
import McpHubPage from "@/app/(site)/[lang]/mcp/page";
import McpPlatformPage from "@/app/(site)/[lang]/mcp/[platform]/page";
import GuidePage from "@/app/(site)/[lang]/guides/[slug]/page";
import GuidesPage from "@/app/(site)/[lang]/guides/page";
import SiteHome from "@/app/(site)/[lang]/page";
import PricingPage from "@/app/(site)/[lang]/pricing/page";
import PrivacyKuAr from "@/app/(site)/[lang]/privacy/page";
import TermsKuAr from "@/app/(site)/[lang]/terms/page";
import DeletionKuAr from "@/app/(site)/[lang]/data-deletion/page";
import { AEO_KEYS, aeoFor, aeoUpdated } from "@/lib/site/aeo";
import { answerFor, answerSlugs, compareSlugs, featureSlugs, guideSlugs } from "@/lib/site/content";
import { DOC_LANG, MCP_PLATFORMS, SITE_LANGS, SITE_ORIGIN, siteUrl, type SiteLang } from "@/lib/site/langs";
import { LEGAL_KEYS, legalGraph } from "@/lib/site/legal-i18n";
import { pricingFacts } from "@/lib/site/pricing";
import { SOCIAL_PROFILES } from "@/lib/site/profiles";
import { aeoNodes, aeoSpeakable, definedTerm, howToFrom, ogImage, organization, planProducts, speakable, webPage, website } from "@/lib/site/seo";

type Node = Record<string, unknown>;

/** The JSON-LD payloads a page element renders (the page's own <script type="application/ld+json">), found by walking its props. */
function ldOf(el: unknown): Node[] {
  const out: Node[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const e = n as { type?: unknown; props?: Record<string, unknown> };
    if (e.type === "script" && e.props?.type === "application/ld+json") {
      const html = (e.props.dangerouslySetInnerHTML as { __html: string }).__html;
      out.push(...(JSON.parse(html)["@graph"] as Node[]));
    }
    if (e.props?.children) walk(e.props.children);
  };
  walk(el);
  return out;
}

const ID_OPTS = (lang: SiteLang) => ({ params: Promise.resolve({ lang }) });

/** Every page graph of one language: [name, page url, nodes]. */
async function graphs(lang: SiteLang): Promise<[string, string, Node[]][]> {
  const list: [string, string, Node[]][] = [
    ["home", siteUrl(lang), ldOf(await SiteHome(ID_OPTS(lang)))],
    ["pricing", siteUrl(lang, "/pricing"), ldOf(await PricingPage(ID_OPTS(lang)))],
    ["about", siteUrl(lang, "/about"), ldOf(await AboutPage(ID_OPTS(lang)))],
    ["guides", siteUrl(lang, "/guides"), ldOf(await GuidesPage(ID_OPTS(lang)))],
  ];
  for (const slug of guideSlugs()) list.push([`guide ${slug}`, siteUrl(lang, `/guides/${slug}`), ldOf(await GuidePage({ params: Promise.resolve({ lang, slug }) }))]);
  list.push(["connect-ai", siteUrl(lang, "/connect-ai"), ldOf(await ConnectAiPage(ID_OPTS(lang)))], ["facts", siteUrl(lang, "/facts"), ldOf(await FactsPage(ID_OPTS(lang)))], ["mcp", siteUrl(lang, "/mcp"), ldOf(await McpHubPage(ID_OPTS(lang)))]);
  for (const platform of MCP_PLATFORMS) list.push([`mcp/${platform}`, siteUrl(lang, `/mcp/${platform}`), ldOf(await McpPlatformPage({ params: Promise.resolve({ lang, platform }) }))]);
  for (const slug of featureSlugs()) list.push([`features/${slug}`, siteUrl(lang, `/features/${slug}`), ldOf(await FeaturePageRoute({ params: Promise.resolve({ lang, slug }) }))]);
  for (const slug of compareSlugs()) list.push([`compare/${slug}`, siteUrl(lang, `/compare/${slug}`), ldOf(await ComparePage({ params: Promise.resolve({ lang, slug }) }))]);
  for (const slug of answerSlugs()) list.push([`answers/${slug}`, siteUrl(lang, `/answers/${slug}`), ldOf(await AnswerPageRoute({ params: Promise.resolve({ lang, slug }) }))]);
  if (lang !== "en") {
    const p = { params: Promise.resolve({ lang }) };
    list.push(["privacy", siteUrl(lang, "/privacy"), ldOf(await PrivacyKuAr(p))], ["terms", siteUrl(lang, "/terms"), ldOf(await TermsKuAr(p))], ["data-deletion", siteUrl(lang, "/data-deletion"), ldOf(await DeletionKuAr(p))]);
  }
  return list;
}

/** Every object in a value, however deep. */
function* objects(v: unknown): Generator<Node> {
  if (Array.isArray(v)) for (const x of v) yield* objects(x);
  else if (v && typeof v === "object") {
    yield v as Node;
    for (const x of Object.values(v)) yield* objects(x);
  }
}

const langValues = new Set(Object.values(DOC_LANG));

describe("structured data of every page, in every language", () => {
  for (const lang of SITE_LANGS) {
    it(`${lang}: the organization and the website come first, in every graph`, async () => {
      for (const [name, , nodes] of await graphs(lang)) {
        expect(nodes[0]["@type"], `${lang}/${name}`).toBe("Organization");
        expect(nodes[1]["@type"], `${lang}/${name}`).toBe("WebSite");
      }
    });

    it(`${lang}: states at most one HowTo per page, a DefinedTerm wherever a page has a definition, and no @id twice`, async () => {
      for (const [name, url, nodes] of await graphs(lang)) {
        expect(nodes.filter((n) => String(n["@id"] ?? "").endsWith("#howto")).length, `${lang}/${name} #howto`).toBeLessThanOrEqual(1);
        const key = name === "home" ? "home" : name.startsWith("guide ") ? `guides/${name.slice(6)}` : name;
        const hasDefinition = name.startsWith("answers/") ? !!answerFor(lang, name.slice(8), 0)?.definition : AEO_KEYS.includes(key as never) && !!aeoFor(lang, key as never).definition;
        const terms = nodes.filter((n) => n["@type"] === "DefinedTerm");
        expect(terms.length, `${lang}/${name} DefinedTerm`).toBe(hasDefinition ? 1 : 0);
        if (hasDefinition) expect(terms[0], `${lang}/${name}`).toMatchObject({ "@id": `${url}#definition`, subjectOf: { "@id": `${url}#webpage` } });
        // a page's date is never older than its answer-engine copy
        const page = nodes.find((n) => n["@id"] === `${url}#webpage`);
        const aeoDate = AEO_KEYS.includes(key as never) ? aeoUpdated(key as never) : null;
        if (page && aeoDate) expect(String(page.dateModified).slice(0, 10) >= aeoDate, `${lang}/${name} dateModified`).toBe(true);
      }
    });

    it(`${lang}: the home page states the "How it works" steps as one HowTo, and never an answer-engine how-to besides`, async () => {
      const nodes = ldOf(await SiteHome(ID_OPTS(lang)));
      const howTos = nodes.filter((n) => n["@type"] === "HowTo");
      expect(howTos).toHaveLength(1);
      expect(howTos[0]["@id"]).toBe(`${siteUrl(lang)}#howto`);
      expect((howTos[0].step as unknown[]).length).toBe(3);
      expect(nodes.find((n) => n["@id"] === `${siteUrl(lang)}#webpage`)!.speakable).toMatchObject({ "@type": "SpeakableSpecification" });
    });

    it(`${lang}: has no aggregateRating and no review anywhere`, async () => {
      for (const [name, , nodes] of await graphs(lang)) {
        const text = JSON.stringify(nodes);
        expect(text, `${lang}/${name}`).not.toMatch(/aggregateRating|"review"|"reviews"|"reviewRating"|ratingValue/i);
      }
    });

    it(`${lang}: has no leftover {token}`, async () => {
      for (const [name, , nodes] of await graphs(lang)) expect(JSON.stringify(nodes), `${lang}/${name}`).not.toMatch(/\{[A-Za-z_][A-Za-z0-9_]*\}/);
    });

    it(`${lang}: every inLanguage is one of the document languages`, async () => {
      for (const [name, , nodes] of await graphs(lang)) {
        for (const o of objects(nodes)) {
          if (!("inLanguage" in o)) continue;
          for (const v of [o.inLanguage].flat()) expect(langValues.has(String(v)), `${lang}/${name}: ${String(v)}`).toBe(true);
        }
      }
    });

    it(`${lang}: @id values are unique in a graph, and every reference to the page's own fragments resolves`, async () => {
      for (const [name, url, nodes] of await graphs(lang)) {
        const defined: string[] = [];
        const refs: string[] = [];
        for (const o of objects(nodes)) {
          const id = o["@id"];
          if (typeof id !== "string") continue;
          if (Object.keys(o).length === 1) refs.push(id);
          // An article's author restates the organization (@id, name, url): JSON-LD merges it, so it is not a second definition.
          else if (id !== `${SITE_ORIGIN}/#organization` || o["@type"] === "Organization" && "description" in o) defined.push(id);
        }
        expect(new Set(defined).size, `${lang}/${name}: ${defined.join(" ")}`).toBe(defined.length);
        for (const r of refs) if (r.startsWith(`${url}#`)) expect(defined, `${lang}/${name} ${r}`).toContain(r);
      }
    });

    it(`${lang}: every Offer is a US dollar price from the pricing facts`, async () => {
      const f = pricingFacts();
      const prices = new Set([...f.plans.map((p) => String(p.price)), ...f.mcp.filter((m) => m.price > 0).map((m) => String(m.price))]);
      for (const [name, , nodes] of await graphs(lang)) {
        for (const o of objects(nodes)) {
          if (o["@type"] !== "Offer") continue;
          expect(o.priceCurrency, `${lang}/${name}`).toBe("USD");
          expect(prices.has(String(o.price)), `${lang}/${name} ${String(o.price)}`).toBe(true);
          const spec = o.priceSpecification as Node | undefined;
          if (spec) {
            expect(spec.priceCurrency).toBe("USD");
            expect(String(spec.price)).toBe(String(o.price));
          }
        }
      }
    });

    it(`${lang}: the pricing page has one Product per plan and one for MCP Unlimited, with the right price`, async () => {
      const f = pricingFacts();
      const url = siteUrl(lang, "/pricing");
      const products = ldOf(await PricingPage(ID_OPTS(lang))).filter((n) => n["@type"] === "Product");
      expect(products).toHaveLength(f.plans.length + f.mcp.filter((m) => m.price > 0).length);
      for (const p of f.plans) {
        const prod = products.find((x) => x["@id"] === `${url}#plan-${p.plan.toLowerCase()}`)!;
        expect(prod, p.plan).toBeTruthy();
        expect((prod.offers as Node).price).toBe(String(p.price));
        expect((prod.offers as Node).seller).toEqual({ "@id": `${SITE_ORIGIN}/#organization` });
        expect(prod.isRelatedTo).toEqual({ "@id": `${SITE_ORIGIN}/#software` });
        expect(prod.image).toBeTruthy();
        expect(prod.brand).toMatchObject({ "@type": "Brand", name: "Gituas" });
        const spec = (prod.offers as Node).priceSpecification as Node;
        if (p.price > 0) expect(spec.billingDuration).toBe("P30D");
        else expect(spec.billingDuration).toBeUndefined();
      }
      expect(products.find((x) => x["@id"] === `${url}#plan-mcp-unlimited`)).toBeTruthy();
      expect(planProducts(lang, f).map((x) => x["@id"])).toEqual(products.map((x) => x["@id"]));
    });

    it(`${lang}: every guide has an Article with an image, a published date and a modified date, joined to its page`, async () => {
      for (const slug of guideSlugs()) {
        const nodes = ldOf(await GuidePage({ params: Promise.resolve({ lang, slug }) }));
        const art = nodes.find((n) => n["@type"] === "Article")!;
        const url = siteUrl(lang, `/guides/${slug}`);
        expect(art, slug).toBeTruthy();
        expect(art.image, slug).toBeTruthy();
        expect(art.datePublished, slug).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+03:00$/);
        expect(art.dateModified, slug).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+03:00$/);
        expect(art.isPartOf).toEqual({ "@id": `${siteUrl(lang, "/guides")}#webpage` });
        expect(art.author).toMatchObject({ "@type": "Organization", "@id": `${SITE_ORIGIN}/#organization`, name: "Gituas" });
        const page = nodes.find((n) => n["@id"] === `${url}#webpage`)!;
        expect(page).toMatchObject({ isPartOf: { "@id": `${SITE_ORIGIN}/#website` }, about: { "@id": `${SITE_ORIGIN}/#software` }, breadcrumb: { "@id": `${url}#breadcrumb` }, mainEntity: { "@id": `${url}#faq` } });
        for (const n of nodes.filter((x) => x["@type"] === "HowTo")) expect(n.image, slug).toBeTruthy();
      }
    });
  }
});

describe("the shared nodes", () => {
  it("the organization has a logo image object, the five platforms and no sameAs until real profiles exist", () => {
    const o = organization() as Node;
    expect(o.logo).toMatchObject({ "@type": "ImageObject", "@id": `${SITE_ORIGIN}/#logo`, width: 512, height: 512, caption: "Gituas" });
    expect(o.image).toEqual({ "@id": `${SITE_ORIGIN}/#logo` });
    for (const p of ["Facebook", "Instagram", "TikTok", "YouTube", "WhatsApp"]) expect(String(o.description)).toContain(p);
    expect(String(o.description)).toContain("24-hour window");
    expect(o.alternateName).toEqual(["گیتواس", "جيتواس"]);
    if (SOCIAL_PROFILES.length === 0) expect(o).not.toHaveProperty("sameAs");
    else expect(o.sameAs).toEqual(SOCIAL_PROFILES);
  });

  it("the website has the Kurdish and Arabic names and no search action", () => {
    const w = website() as Node;
    expect(w.alternateName).toEqual(["گیتواس", "جيتواس"]);
    expect(JSON.stringify(w)).not.toContain("SearchAction");
  });

  it("the software node offers an aggregate from free to the dearest plan", async () => {
    const f = pricingFacts();
    const soft = ldOf(await SiteHome(ID_OPTS("en"))).find((n) => n["@type"] === "SoftwareApplication")!;
    expect(soft.url).toBe(SITE_ORIGIN);
    expect(soft.isAccessibleForFree).toBe(true);
    expect(soft.image).toBeTruthy();
    const agg = soft.offers as Node;
    expect(agg).toMatchObject({ "@type": "AggregateOffer", lowPrice: "0", highPrice: String(Math.max(...f.plans.map((p) => p.price))), priceCurrency: "USD" });
    expect(agg.offerCount).toBe((agg.offers as Node[]).length);
    expect((agg.offers as Node[]).filter((o) => o.category === "add-on")).toHaveLength(f.mcp.filter((m) => m.price > 0).length);
  });
});

describe("legal pages", () => {
  it("each has a WebPage and a breadcrumb, English at its own address (not under /en/)", () => {
    for (const key of LEGAL_KEYS) {
      for (const lang of SITE_LANGS) {
        const nodes = (JSON.parse(legalGraph(lang, key)) as { "@graph": Node[] })["@graph"];
        const url = lang === "en" ? `${SITE_ORIGIN}/${key}` : siteUrl(lang, `/${key}`);
        expect(nodes.map((n) => n["@type"]), `${lang}/${key}`).toEqual(["Organization", "WebSite", "WebPage", "BreadcrumbList"]);
        expect(nodes[2]["@id"]).toBe(`${url}#webpage`);
        expect(nodes[2].url).toBe(url);
        expect(nodes[3]["@id"]).toBe(`${url}#breadcrumb`);
      }
    }
  });
});

describe("share pictures", () => {
  it("fall back to the general picture for a page type that has no file, and use the file when it exists", () => {
    expect(ogImage("en").url).toMatch(/^https:\/\/gituas\.com\/og\/(home-en|gituas-1200x630)\.png$/);
    expect(ogImage("ar", "pricing")).toMatchObject({ width: 1200, height: 630 });
    expect(ogImage("ku", "facts").url).toMatch(/^https:\/\/gituas\.com\/og\/(facts-ku|gituas-1200x630)\.png$/);
  });
});

describe("answer-engine structured data helpers", () => {
  const def = { id: "definition" as const, term: "Gituas", alternateNames: ["گیتواس", "جيتواس"], text: "Gituas is an AI assistant for shops in Kurdistan and Iraq that answers comments and messages." };
  const url = siteUrl("en", "/pricing");

  it("builds a DefinedTerm joined to the page's WebPage by @id", () => {
    expect(definedTerm({ lang: "en", url, def })).toEqual({
      "@type": "DefinedTerm",
      "@id": `${url}#definition`,
      name: "Gituas",
      alternateName: ["گیتواس", "جيتواس"],
      description: def.text,
      inLanguage: "en",
      url: `${url}#definition`,
      subjectOf: { "@id": `${url}#webpage` },
    });
  });

  it("builds a HowTo with positioned, named steps and an image", () => {
    const n = howToFrom({ id: `${url}#howto`, name: "How to pay", steps: [{ name: "Open", text: "Open the pricing page." }, { name: "Pay", text: "Pay with the method you prefer." }], lang: "en" });
    expect(n).toMatchObject({ "@type": "HowTo", "@id": `${url}#howto`, name: "How to pay", inLanguage: "en" });
    expect(n.image).toBeTruthy();
    expect((n.step as Node[]).map((s) => [s.position, s.name])).toEqual([[1, "Open"], [2, "Pay"]]);
  });

  it("emits a HowTo from the copy only where the page may have one", () => {
    const aeo = { definition: def, blocks: [], howTo: { name: "How to pay", steps: [{ name: "a", text: "b" }] } };
    expect(aeoNodes({ lang: "en", url, aeo, allowHowTo: true }).map((n) => n["@type"])).toEqual(["DefinedTerm", "HowTo"]);
    expect(aeoNodes({ lang: "en", url, aeo, allowHowTo: false }).map((n) => n["@type"])).toEqual(["DefinedTerm"]);
    expect(aeoNodes({ lang: "en", url, aeo: { blocks: [] }, allowHowTo: true })).toEqual([]);
  });

  it("lists only the selectors that exist: the answer when short, the definition, the speakable blocks", () => {
    const block = { id: "x", q: "Q?", a: "A." };
    expect(aeoSpeakable({ blocks: [] })).toEqual([]);
    expect(aeoSpeakable({ blocks: [], definition: def }, { answerWords: 70 })).toEqual([".site-answer", ".site-definition"]);
    expect(aeoSpeakable({ blocks: [block, { ...block, id: "y", speakable: true }] }, { answerWords: 71 })).toEqual([".site-aeo-speak"]);
    expect(speakable([])).toBeNull();
    expect(speakable([".site-answer"])).toEqual({ "@type": "SpeakableSpecification", cssSelector: [".site-answer"] });
  });

  it("puts speakable on the WebPage node only when there is a selector", () => {
    expect(webPage({ lang: "en", path: "/pricing", name: "n", description: "d" })).not.toHaveProperty("speakable");
    expect(webPage({ lang: "en", path: "/pricing", name: "n", description: "d", speakable: [".site-definition"] }).speakable).toEqual({ "@type": "SpeakableSpecification", cssSelector: [".site-definition"] });
  });
});
