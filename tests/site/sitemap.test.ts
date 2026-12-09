import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "gituas.com" }) }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import robots, { AI_AND_SEARCH_BOTS } from "@/app/robots";
import sitemap from "@/app/sitemap";
import { aeoKeyForPath, aeoUpdated, latestDate } from "@/lib/site/aeo";
import { CONTENT_UPDATED, guideFor, guideSlugs } from "@/lib/site/content";
import { SITE_LANGS, siteUrl } from "@/lib/site/langs";
import { LEGAL_KEYS, LEGAL_UPDATED } from "@/lib/site/legal-i18n";
import { SITE_PAGES } from "@/lib/site/pages";

type Entry = Awaited<ReturnType<typeof sitemap>>[number];
const byUrl = async () => new Map((await sitemap()).map((e) => [e.url, e as Entry & { alternates?: { languages: Record<string, string> } }]));

describe("sitemap", () => {
  it("lists every registered page in every language, and every guide", async () => {
    const m = await byUrl();
    for (const p of SITE_PAGES) for (const lang of SITE_LANGS) expect(m.has(siteUrl(lang, p.path)), `${lang}${p.path}`).toBe(true);
    for (const slug of guideSlugs()) for (const lang of SITE_LANGS) expect(m.has(siteUrl(lang, `/guides/${slug}`))).toBe(true);
  });

  it("gives every URL its own last-modified date, the newer of the page's registry entry (or guide file) and its answer-engine copy, not one site-wide date", async () => {
    const m = await byUrl();
    for (const p of SITE_PAGES) for (const lang of SITE_LANGS) expect(m.get(siteUrl(lang, p.path))!.lastModified, `${lang}${p.path}`).toBe(latestDate(p.updated, aeoKeyForPath(p.path) ? aeoUpdated(aeoKeyForPath(p.path)!) : null));
    for (const slug of guideSlugs()) for (const lang of SITE_LANGS) expect(m.get(siteUrl(lang, `/guides/${slug}`))!.lastModified).toBe(latestDate(guideFor("en", slug)?.updated ?? CONTENT_UPDATED, aeoUpdated(`guides/${slug}`)));
    const all = (await sitemap()).map((e) => String(e.lastModified));
    expect(all.every(Boolean)).toBe(true);
    expect(new Set(all).size).toBeGreaterThan(1);
  });

  it("drops changefreq and priority (search engines ignore them)", async () => {
    for (const e of await sitemap()) {
      expect(e).not.toHaveProperty("changeFrequency");
      expect(e).not.toHaveProperty("priority");
    }
  });

  it("lists the English legal pages at their own addresses with the same four alternates as the translations", async () => {
    const m = await byUrl();
    for (const key of LEGAL_KEYS) {
      const en = m.get(`https://gituas.com/${key}`)!;
      expect(en, key).toBeTruthy();
      expect(en.lastModified).toBe(LEGAL_UPDATED[key]);
      expect(Object.keys(en.alternates!.languages).sort()).toEqual(["ar", "en", "ku", "x-default"]);
      expect(en.alternates!.languages["x-default"]).toBe(`https://gituas.com/${key}`);
      expect(m.get(siteUrl("ku", `/${key}`))!.alternates).toEqual(en.alternates);
    }
  });

  it("lists no URL twice", async () => {
    const urls = (await sitemap()).map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("robots on the shop domain", () => {
  it("keeps the general rule and adds a group per named AI and search crawler, each with the same disallow list", async () => {
    const r = await robots();
    const rules = r.rules as { userAgent: string; allow: string; disallow: string[] }[];
    expect(rules[0].userAgent).toBe("*");
    for (const bot of ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Claude-SearchBot", "ClaudeBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Bingbot", "Googlebot", "Google-Extended", "Applebot", "Applebot-Extended", "CCBot"]) {
      const g = rules.find((x) => x.userAgent === bot);
      expect(g, bot).toBeTruthy();
      expect(g!.allow).toBe("/");
      expect(g!.disallow).toEqual(rules[0].disallow);
    }
    expect(rules).toHaveLength(1 + AI_AND_SEARCH_BOTS.length);
    expect(rules[0].disallow).toContain("/app/");
    expect(rules[0].disallow).toContain("/api/");
  });

  it("has a sitemap and no Host line", async () => {
    const r = await robots();
    expect(r.sitemap).toBe("https://gituas.com/sitemap.xml");
    expect(r).not.toHaveProperty("host");
  });
});
