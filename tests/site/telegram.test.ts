// Telegram on the public site (TP36): in every list of platforms, in the connect and how-to content, in llms.txt and on its own MCP page,
// in all three languages, without any claim Telegram cannot back.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import ConnectAiPage from "@/app/(site)/[lang]/connect-ai/page";
import McpPlatformPage from "@/app/(site)/[lang]/mcp/[platform]/page";
import { publicTools, toolCount } from "@/lib/mcp/catalog";
import { aeoFor } from "@/lib/site/aeo";
import { CHROME } from "@/lib/site/chrome";
import { answerFor, factsFor, featureFor, guideFor, guidesFor, landingFor, mcpHubFor, mcpPlatformFor } from "@/lib/site/content";
import { MCP_PLATFORMS, SITE_LANGS, SITE_PLATFORMS, type SiteLang } from "@/lib/site/langs";
import { llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { SITE_PAGES } from "@/lib/site/pages";
import { telegramPublicTools } from "@/lib/site/telegram-tools";
import { telegramTools } from "@/lib/mcp/tools/telegram";

const html = (v: unknown) => renderToStaticMarkup(v as Parameters<typeof renderToStaticMarkup>[0]);
const p = <T extends object>(o: T) => ({ params: Promise.resolve(o) });

/** How the platform is named in each language (Sorani and Arabic spellings of the site's own wording). */
const NAME: Record<SiteLang, string> = { en: "Telegram", ku: "تێلێگرام", ar: "تيليغرام" };

function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (v && typeof v === "object") for (const k of Object.keys(v)) yield* strings((v as Record<string, unknown>)[k]);
}
const sentences = (text: string) => text.split(/(?<=[.!?؟۔])\s+/);

describe("Telegram on the public site", () => {
  it("is a site platform with its own MCP page, apart from the catalog's five platforms", () => {
    expect(SITE_PLATFORMS).toContain("telegram");
    expect(MCP_PLATFORMS as readonly string[]).not.toContain("telegram");
    expect(SITE_PAGES.map((x) => x.path)).toContain("/mcp/telegram");
  });

  it("does not change the public tool count: Telegram's tools are a separate set", () => {
    expect(toolCount()).toBe(publicTools().length);
    const names = new Set(publicTools().map((t) => t.name));
    for (const t of telegramTools) expect(names.has(t.name), t.name).toBe(false);
    expect(telegramPublicTools().length).toBe(telegramTools.length);
    expect(telegramPublicTools().length).toBeGreaterThan(20);
  });

  it("names Telegram in every list of platforms, in each language", () => {
    for (const lang of SITE_LANGS) {
      const n = NAME[lang];
      const landing = landingFor(lang);
      for (const [where, text] of Object.entries({
        // The headline is a sentence about Claude; the line under it names the platforms.
        lead: landing.lead,
        definition: landing.definition,
        mcpHub: mcpHubFor(lang).answer,
        mcpHubH1: mcpHubFor(lang).h1,
        connectAi: CHROME[lang].connectAi.intro,
        connectAiDescription: CHROME[lang].connectAi.metaDescription,
        homeAnswerPage: aeoFor(lang, "home").definition?.text ?? "",
        aboutTrademark: aeoFor(lang, "about").blocks[0].a,
        factsDefinition: aeoFor(lang, "facts").definition?.text ?? "",
        mcpDefinition: aeoFor(lang, "mcp").definition?.text ?? "",
        connectAccounts: answerFor(lang, "connect-accounts", publicTools().length)!.answer,
        platformName: CHROME[lang].platforms.telegram,
      })) {
        expect(text, `${lang} ${where}`).toContain(n);
      }
      const facts = factsFor(lang, publicTools().length);
      expect(facts.sections[0].rows.find((r) => r.value.includes(n)), `${lang} facts platforms row`).toBeTruthy();
      expect(landing.faq.some((f) => f.q.includes(n) || f.a.includes(n)), `${lang} landing faq`).toBe(true);
    }
  });

  it("has the connect guide in every language, linked from its MCP page", async () => {
    for (const lang of SITE_LANGS) {
      expect(guidesFor(lang).some((g) => g.slug === "connect-telegram-bot"), lang).toBe(true);
      const g = guideFor(lang, "connect-telegram-bot")!;
      expect(g.sections.length).toBeGreaterThanOrEqual(5);
      const page = html(await McpPlatformPage(p({ lang, platform: "telegram" })));
      expect(page, `${lang} telegram page`).toContain(`/${lang}/guides/connect-telegram-bot`);
    }
  });

  it("lists every Telegram tool on the Telegram page and on the connect page, and on no other platform page", async () => {
    for (const lang of SITE_LANGS) {
      const tg = html(await McpPlatformPage(p({ lang, platform: "telegram" })));
      const connect = html(await ConnectAiPage(p({ lang })));
      for (const t of telegramTools) {
        expect(tg, `${lang} telegram page: ${t.name}`).toContain(`>${t.name}</code>`);
        expect(connect, `${lang} connect page: ${t.name}`).toContain(`>${t.name}</code>`);
      }
      for (const platform of MCP_PLATFORMS) {
        const other = html(await McpPlatformPage(p({ lang, platform })));
        for (const t of telegramTools) expect(other.includes(`>${t.name}</code>`), `${lang} ${platform}: ${t.name}`).toBe(false);
      }
    }
  });

  it("is in llms.txt and llms-full.txt: platforms, the guide, the MCP page and the tools", () => {
    expect(llmsTxt()).toContain("Telegram");
    expect(llmsTxt()).toContain("/mcp/telegram");
    expect(llmsTxt()).toContain("/guides/connect-telegram-bot");
    expect(llmsFullTxt()).toContain("/mcp/telegram");
    for (const t of telegramTools) expect(llmsTxt(), t.name).toContain(`\`${t.name}\``);
    const firstParagraph = llmsTxt().split("## Main pages")[0];
    expect(firstParagraph).toContain("Telegram");
  });

  it("never claims what Telegram cannot give: no post views or read receipts, no token in a chat, bot made in BotFather", () => {
    const en: string[] = [
      ...strings(guideFor("en", "connect-telegram-bot")),
      ...strings(mcpPlatformFor("en", "telegram")),
      ...strings(aeoFor("en", "mcp/telegram")),
      ...strings(aeoFor("en", "guides/connect-telegram-bot")),
    ];
    const text = en.join("\n");
    for (const s of en.flatMap(sentences).filter((x) => !x.trim().endsWith("?"))) {
      if (/post views|view count|views of a post|read receipt|read mark|read marks|delivery mark|analytics/i.test(s)) {
        expect(s, "a claim about views or read marks must be a negation").toMatch(/\b(no|not|never|cannot|does not|doesn't|without|nothing|neither)\b/i);
      }
      if (/\btoken\b/i.test(s) && /\b(chat|AI app|assistant|Claude|ChatGPT)\b/i.test(s)) {
        expect(s, "the token is only ever pasted on the Telegram page").toMatch(/\b(never|not|no|only|refus|cannot|without)\w*/i);
      }
    }
    expect(text).toContain("@BotFather");
    expect(text).toMatch(/Telegram page/);
    // The same holds for the pages of the other lists: nothing says Telegram can be reached without a bot the person made.
    for (const lang of SITE_LANGS) expect([...strings(landingFor(lang))].join("\n")).not.toMatch(/ only (in|for) (Kurdistan|Iraq)/i);
  });

  it("keeps the dates honest: the Telegram pages are marked with the content date", () => {
    const page = SITE_PAGES.find((x) => x.path === "/mcp/telegram")!;
    expect(page.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(aeoFor("en", "mcp/telegram").blocks.length).toBeGreaterThan(0);
  });

  it("suggests owner alerts on Telegram in the MCP page, the guide, the feature page and llms.txt, in every language, with no claim Telegram cannot back", () => {
    const WORD: Record<SiteLang, RegExp> = { en: /alerts?/i, ku: /ئاگاداری/, ar: /تنبيه/ };
    for (const lang of SITE_LANGS) {
      const page = mcpPlatformFor(lang, "telegram")!;
      const guide = guideFor(lang, "connect-telegram-bot")!;
      const feature = featureFor(lang, "inbox-auto-reply")!;
      expect(WORD[lang].test(page.intro), `${lang} mcp intro`).toBe(true);
      expect(page.asks.some((a) => /my own Telegram|تێلێگرامی خۆم|تيليغرام الخاص/.test(a)), `${lang} mcp asks`).toBe(true);
      expect(page.limits.some((l) => /60/.test(l) || /٦٠/.test(l)), `${lang} mcp limit`).toBe(true);
      const steps = guide.steps ?? [];
      expect(steps.length, `${lang} guide steps`).toBe(7);
      expect(WORD[lang].test(steps[5].name + steps[5].text), `${lang} guide step`).toBe(true);
      expect(guide.faq.some((f) => WORD[lang].test(f.a)), `${lang} guide faq`).toBe(true);
      expect(WORD[lang].test(JSON.stringify(guide.sections)), `${lang} guide section`).toBe(true);
      expect(WORD[lang].test(JSON.stringify(feature.details)), `${lang} feature details`).toBe(true);
      expect(feature.faq.some((f) => WORD[lang].test(f.a)), `${lang} feature faq`).toBe(true);
      for (const key of ["mcp/telegram", "guides/connect-telegram-bot", "features/inbox-auto-reply"] as const) {
        const blocks = aeoFor(lang, key as never).blocks;
        expect(blocks.some((b) => /owner-alerts/.test(b.id)), `${lang} ${key} aeo`).toBe(true);
      }
    }
    expect(llmsTxt()).toMatch(/in their own Telegram/);
    expect(llmsTxt()).toMatch(/links? their own Telegram/);
    expect(llmsFullTxt()).toMatch(/owner can also link their own Telegram|link their own Telegram/);
    // Claims to avoid: instant or guaranteed delivery, reaching a person who did not press Start, alerts with a revoked token, a price.
    const all = [...strings(mcpPlatformFor("en", "telegram")), ...strings(guideFor("en", "connect-telegram-bot")), ...strings(featureFor("en", "inbox-auto-reply")), ...strings(aeoFor("en", "mcp/telegram")), llmsTxt()].join("\n");
    for (const s of sentences(all).filter((x) => /alert/i.test(x))) {
      expect(s, s).not.toMatch(/\b(instant|instantly|guaranteed|always arrives|immediately)\b/i);
      expect(s, s).not.toMatch(/[$]\s?\d|\bfree of charge\b|\bper month\b/i);
    }
  });

  it("keeps the public tool counts the same with owner alerts", () => {
    expect(publicTools().length).toBe(toolCount());
    expect(telegramPublicTools().length).toBe(telegramTools.length);
  });
});
