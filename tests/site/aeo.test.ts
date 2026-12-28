import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { AEO_KEYS, aeoFor, aeoKeyForPath, aeoUpdated, latestDate } from "@/lib/site/aeo";
import type { AeoFile, AeoPageCopy, AnswerBlock } from "@/lib/site/aeo-types";
import { answerFor, answerSlugs, compareSlugs, featureSlugs, guideSlugs } from "@/lib/site/content";
import { SITE_PLATFORMS, SITE_LANGS, type SiteLang } from "@/lib/site/langs";
import { SITE_PAGES } from "@/lib/site/pages";

const DIR = "src/lib/site/content/aeo";
// Dates are written in Baghdad time (UTC+3), so "today" is the Baghdad date, not the UTC one (between 00:00 and 03:00 they differ).
const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

// CONTRACT section 3: the exact file names and the page key each one carries.
const EXPECTED: Record<string, string> = {
  "home.json": "home",
  "pricing.json": "pricing",
  "about.json": "about",
  "connect-ai.json": "connect-ai",
  "facts.json": "facts",
  "mcp.json": "mcp",
  "mcp-facebook.json": "mcp/facebook",
  "mcp-instagram.json": "mcp/instagram",
  "mcp-whatsapp.json": "mcp/whatsapp",
  "mcp-tiktok.json": "mcp/tiktok",
  "mcp-youtube.json": "mcp/youtube",
  "mcp-telegram.json": "mcp/telegram",
  "guide-connect-telegram-bot.json": "guides/connect-telegram-bot",
  "guide-automatic-replies-facebook-instagram-comments.json": "guides/automatic-replies-facebook-instagram-comments",
  "guide-sell-on-social-media-iraq-kurdistan.json": "guides/sell-on-social-media-iraq-kurdistan",
  "guide-kurdish-ai-video-ads.json": "guides/kurdish-ai-video-ads",
  "guide-boost-which-post-and-audience.json": "guides/boost-which-post-and-audience",
  "guide-kurdish-voice-notes-and-orders.json": "guides/kurdish-voice-notes-and-orders",
  "guide-ai-replies-without-inventing-prices.json": "guides/ai-replies-without-inventing-prices",
  "guide-connect-facebook-page-business-portfolio.json": "guides/connect-facebook-page-business-portfolio",
  "guide-reply-to-instagram-comments-with-claude.json": "guides/reply-to-instagram-comments-with-claude",
  "guide-reply-to-instagram-dms-with-claude.json": "guides/reply-to-instagram-dms-with-claude",
  "guide-answer-facebook-page-comments-with-claude.json": "guides/answer-facebook-page-comments-with-claude",
  "guide-upload-to-youtube-from-claude.json": "guides/upload-to-youtube-from-claude",
  "guide-schedule-instagram-facebook-posts-from-claude.json": "guides/schedule-instagram-facebook-posts-from-claude",
  "guide-send-whatsapp-messages-from-claude.json": "guides/send-whatsapp-messages-from-claude",
  "guide-reply-to-messenger-messages-with-claude.json": "guides/reply-to-messenger-messages-with-claude",
  "guide-kurdish-arabic-sellers-in-europe.json": "guides/kurdish-arabic-sellers-in-europe",
  "feature-comment-auto-reply.json": "features/comment-auto-reply",
  "feature-inbox-auto-reply.json": "features/inbox-auto-reply",
  "feature-kurdish-arabic-replies.json": "features/kurdish-arabic-replies",
  "feature-schedule-posts.json": "features/schedule-posts",
  "compare-ai-replies-vs-keyword-bots.json": "compare/ai-replies-vs-keyword-bots",
  "compare-gituas-vs-manychat.json": "compare/gituas-vs-manychat",
  "compare-gituas-vs-mangbot.json": "compare/gituas-vs-mangbot",
  "compare-gituas-vs-metricool-mcp.json": "compare/gituas-vs-metricool-mcp",
  "compare-gituas-vs-buffer-mcp.json": "compare/gituas-vs-buffer-mcp",
};

const raw = (file: string): AeoFile => JSON.parse(readFileSync(`${DIR}/${file}`, "utf8")) as AeoFile;
const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;
const RESERVED = new Set(["faq", "how", "features", "features-h", "audience", "market", "pricing", "mcp-h", "definition", "howto"]);
const ALLOWS_HOWTO = new Set(["home", "pricing", "guides/ai-replies-without-inventing-prices"]);

/** Every page's copy in every language, filled (tokens replaced), as [where, key, lang, copy]. */
const all = (): [string, string, SiteLang, AeoPageCopy][] => AEO_KEYS.flatMap((key) => SITE_LANGS.map((lang) => [`${key}/${lang}`, key, lang, aeoFor(lang, key)] as [string, string, SiteLang, AeoPageCopy]));

describe("answer-engine files", () => {
  it("has exactly the files of the contract, each carrying its own page key and a real ISO date that is not in the future", () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()).toEqual(Object.keys(EXPECTED).sort());
    expect([...AEO_KEYS].sort()).toEqual(Object.values(EXPECTED).sort());
    for (const [file, key] of Object.entries(EXPECTED)) {
      const f = raw(file);
      expect(f.page, file).toBe(key);
      expect(f.updated, file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.updated <= today, `${file} ${f.updated}`).toBe(true);
      expect(aeoUpdated(key as never), file).toBe(f.updated);
      for (const lang of SITE_LANGS) expect(Array.isArray(f[lang].blocks), `${file}/${lang}`).toBe(true);
    }
  });

  it("has a file for every page that the website builds (guides, features, comparisons, platforms)", () => {
    const keys = new Set<string>(AEO_KEYS);
    for (const s of guideSlugs()) expect(keys.has(`guides/${s}`), s).toBe(true);
    for (const s of featureSlugs()) expect(keys.has(`features/${s}`), s).toBe(true);
    for (const s of compareSlugs()) expect(keys.has(`compare/${s}`), s).toBe(true);
    for (const p of SITE_PLATFORMS) expect(keys.has(`mcp/${p}`), p).toBe(true);
  });

  it("returns an empty copy for an unknown key, and the newest of some dates", () => {
    expect(aeoFor("en", "guides/nothing-here")).toEqual({ blocks: [] });
    expect(latestDate("2026-01-02", null, "2026-03-04", undefined, "2026-02-01")).toBe("2026-03-04");
    expect(aeoKeyForPath("")).toBe("home");
    expect(aeoKeyForPath("/mcp/whatsapp")).toBe("mcp/whatsapp");
    expect(aeoKeyForPath("/guides")).toBeNull();
  });

  it("keeps the same blocks, lists, tables and how-to steps in all three languages", () => {
    for (const key of AEO_KEYS) {
      const en = aeoFor("en", key);
      for (const lang of SITE_LANGS) {
        const c = aeoFor(lang, key);
        const w = `${key}/${lang}`;
        expect(c.blocks.map((b) => b.id), w).toEqual(en.blocks.map((b) => b.id));
        expect(!!c.definition, `${w} definition`).toBe(!!en.definition);
        expect(!!c.howTo, `${w} howTo`).toBe(!!en.howTo);
        expect(c.howTo?.steps.length, `${w} howTo steps`).toBe(en.howTo?.steps.length);
        c.blocks.forEach((b, i) => {
          const e = en.blocks[i];
          expect(b.list?.items.length, `${w}#${b.id} list`).toBe(e.list?.items.length);
          expect(b.list?.ordered, `${w}#${b.id} ordered`).toBe(e.list?.ordered);
          expect(b.table?.columns.length, `${w}#${b.id} columns`).toBe(e.table?.columns.length);
          expect(b.table?.rows.length, `${w}#${b.id} rows`).toBe(e.table?.rows.length);
          expect(b.link?.path, `${w}#${b.id} link`).toBe(e.link?.path);
        });
      }
    }
  });

  it("writes each answer at the length a search result or an assistant quotes: 40-60 words in English, 30-80 in Kurdish and Arabic", () => {
    for (const [where, , lang, c] of all()) {
      for (const b of c.blocks) {
        const n = words(b.a);
        const [min, max] = lang === "en" ? [40, 60] : [30, 80];
        expect(n, `${where}#${b.id} answer has ${n} words`).toBeGreaterThanOrEqual(min);
        expect(n, `${where}#${b.id} answer has ${n} words`).toBeLessThanOrEqual(max);
      }
      if (c.definition) {
        const n = words(c.definition.text);
        if (lang === "en") {
          expect(n, `${where} definition has ${n} words`).toBeGreaterThanOrEqual(20);
          expect(n, `${where} definition has ${n} words`).toBeLessThanOrEqual(50);
          expect(c.definition.text.startsWith(c.definition.term), `${where} definition starts with its term`).toBe(true);
        } else {
          expect(c.definition.text.split(/\s+/).slice(0, 5).join(" "), `${where} definition names its term early`).toContain(c.definition.term);
        }
        expect(c.definition.id).toBe("definition");
      }
    }
  });

  it("keeps each block's parts inside the contract: ids, question marks, 0-4 blocks, short lists, small tables, a how-to of 3-8 steps", () => {
    for (const [where, key, lang, c] of all()) {
      expect(c.blocks.length, where).toBeLessThanOrEqual(4);
      const ids = c.blocks.map((b) => b.id);
      expect(new Set(ids).size, `${where} ids are unique`).toBe(ids.length);
      for (const b of c.blocks as AnswerBlock[]) {
        expect(b.id, where).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        expect(b.id.length, `${where}#${b.id}`).toBeLessThanOrEqual(40);
        expect(RESERVED.has(b.id), `${where}#${b.id} is reserved`).toBe(false);
        expect(b.id.startsWith("faq-"), `${where}#${b.id} looks like a FAQ anchor`).toBe(false);
        expect(b.q.trim().endsWith(lang === "en" ? "?" : "؟"), `${where}#${b.id} question: ${b.q}`).toBe(true);
        if (b.list) {
          expect(b.list.items.length, `${where}#${b.id} list`).toBeGreaterThanOrEqual(3);
          expect(b.list.items.length, `${where}#${b.id} list`).toBeLessThanOrEqual(8);
          if (lang === "en") for (const x of b.list.items) expect(words(x), `${where}#${b.id} item "${x}"`).toBeLessThanOrEqual(25);
        }
        if (b.table) {
          const n = b.table.columns.length;
          expect(n, `${where}#${b.id} columns`).toBeGreaterThanOrEqual(2);
          expect(n, `${where}#${b.id} columns`).toBeLessThanOrEqual(5);
          expect(b.table.rows.length, `${where}#${b.id} rows`).toBeGreaterThanOrEqual(2);
          expect(b.table.rows.length, `${where}#${b.id} rows`).toBeLessThanOrEqual(10);
          for (const r of b.table.rows) expect(r.cells.length, `${where}#${b.id} row "${r.head}"`).toBe(n - 1);
          if (lang === "en") expect(words(b.table.caption), `${where}#${b.id} caption`).toBeLessThanOrEqual(12);
          expect(b.table.caption.trim().length, `${where}#${b.id} caption`).toBeGreaterThan(0);
        }
      }
      if (c.howTo) {
        expect(c.howTo.steps.length, `${where} howTo`).toBeGreaterThanOrEqual(3);
        expect(c.howTo.steps.length, `${where} howTo`).toBeLessThanOrEqual(8);
        if (lang === "en") {
          expect(c.howTo.name, where).toMatch(/^How to /);
          if (c.howTo.description) expect(words(c.howTo.description), `${where} howTo description`).toBeLessThanOrEqual(30);
          for (const s of c.howTo.steps) {
            expect(words(s.name), `${where} step "${s.name}"`).toBeLessThanOrEqual(8);
            expect(words(s.text), `${where} step "${s.name}"`).toBeGreaterThanOrEqual(8);
            expect(words(s.text), `${where} step "${s.name}"`).toBeLessThanOrEqual(40);
          }
        }
      }
      expect(key, where).toBeTruthy();
    }
  });

  it("links only to pages that exist", () => {
    const valid = new Set<string>(["", "/guides", ...SITE_PAGES.map((p) => p.path), ...guideSlugs().map((s) => `/guides/${s}`), ...featureSlugs().map((s) => `/features/${s}`), ...compareSlugs().map((s) => `/compare/${s}`), ...answerSlugs().map((s) => `/answers/${s}`), ...SITE_PLATFORMS.map((p) => `/mcp/${p}`)]);
    for (const [where, , , c] of all()) for (const b of c.blocks) if (b.link) expect(valid.has(b.link.path), `${where}#${b.id} links to ${b.link.path}`).toBe(true);
  });

  it("states a how-to only on the pages whose structured data may carry one (no second HowTo node)", () => {
    for (const [where, key, , c] of all()) if (c.howTo) expect(ALLOWS_HOWTO.has(key), `${where} has a how-to`).toBe(true);
  });
});

describe("answer pages", () => {
  const PAGES = ["messaging-windows", "connect-accounts"];

  it("has the two pages of the contract", () => {
    expect([...answerSlugs()].sort()).toEqual([...PAGES].sort());
    for (const s of PAGES) expect(existsSync(`src/lib/site/content/answers/${s}.json`), s).toBe(true);
    expect(answerFor("en", "nothing-here")).toBeNull();
  });

  it("keeps the same slug, blocks, FAQ and related pages in all three languages, and fills every field", () => {
    for (const slug of answerSlugs()) {
      const en = answerFor("en", slug, 40)!;
      for (const lang of SITE_LANGS) {
        const a = answerFor(lang, slug, 40)!;
        const w = `${slug}/${lang}`;
        expect(a.slug, w).toBe(slug);
        expect(a.blocks.map((b) => b.id), w).toEqual(en.blocks.map((b) => b.id));
        expect(a.faq.length, `${w} faq`).toBe(en.faq.length);
        expect(a.faq.length, `${w} faq`).toBeGreaterThanOrEqual(3);
        expect(a.faq.length, `${w} faq`).toBeLessThanOrEqual(5);
        expect(a.blocks.length, `${w} blocks`).toBeGreaterThanOrEqual(2);
        expect(a.blocks.length, `${w} blocks`).toBeLessThanOrEqual(5);
        expect(!!a.definition, `${w} definition`).toBe(!!en.definition);
        expect(!!a.howTo, `${w} howTo`).toBe(!!en.howTo);
        expect(a.related, `${w} related`).toEqual(en.related);
        for (const g of a.related.guides) expect(guideSlugs(), `${w} related guide`).toContain(g);
        for (const f of a.related.features) expect(featureSlugs(), `${w} related feature`).toContain(f);
        for (const m of a.related.mcp) expect(SITE_PLATFORMS as readonly string[], `${w} related platform`).toContain(m);
        expect(a.metaTitle.length, `${w} title`).toBeGreaterThan(10);
        expect(a.metaTitle.length, `${w} title`).toBeLessThanOrEqual(64);
        expect(a.metaDescription.length, `${w} description`).toBeGreaterThanOrEqual(120);
        expect(a.metaDescription.length, `${w} description`).toBeLessThanOrEqual(158);
        const n = words(a.answer);
        const [min, max] = lang === "en" ? [40, 60] : [30, 80];
        expect(n, `${w} answer has ${n} words`).toBeGreaterThanOrEqual(min);
        expect(n, `${w} answer has ${n} words`).toBeLessThanOrEqual(max);
        expect(a.h1.trim().endsWith(lang === "en" ? "?" : "؟"), `${w} h1: ${a.h1}`).toBe(true);
        expect(a.updated, w).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(JSON.stringify(a), `${w} leftover token`).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}/);
      }
    }
  });
});
