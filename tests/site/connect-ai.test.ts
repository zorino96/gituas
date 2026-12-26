import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import ConnectAiPage from "@/app/(site)/[lang]/connect-ai/page";
import McpHubPage from "@/app/(site)/[lang]/mcp/page";
import SiteHome from "@/app/(site)/[lang]/page";
import { CLAUDE_DIRECTORY_URL, GLAMA_URL, LOBEHUB_URL, MCP_HUNTER_URL, MCP_REGISTRY_URL } from "@/lib/mcp/public-info";
import { publicTools } from "@/lib/mcp/catalog";
import { CHROME } from "@/lib/site/chrome";
import { pricingFacts } from "@/lib/site/pricing";
import { SITE_PLATFORMS, SITE_LANGS } from "@/lib/site/langs";
import { llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { softwareApplication } from "@/lib/site/seo";
import { landingFor } from "@/lib/site/content";

const render = async (lang: string) => renderToStaticMarkup(await ConnectAiPage({ params: Promise.resolve({ lang }) }));

/** The <a> tags that point at Gituas's page in the Claude Directory. */
const directoryLinks = (html: string): string[] => html.match(/<a [^>]*href="https:\/\/claude\.ai\/directory\/connectors\/gituas"[^>]*>/g) ?? [];

describe("Connect your AI page and docs", () => {
  it("renders every tool the server registers, in all 3 languages, straight from the catalog", async () => {
    const tools = publicTools();
    expect(tools.length).toBeGreaterThan(70);
    for (const lang of SITE_LANGS) {
      const html = await render(lang);
      for (const t of tools) expect(html, `${lang}: ${t.name}`).toContain(`>${t.name}</code>`);
    }
  });
  it("groups the tools by platform with a link to each platform page", async () => {
    for (const lang of SITE_LANGS) {
      const html = await render(lang);
      for (const p of SITE_PLATFORMS) expect(html, `${lang}/${p}`).toContain(`href="/${lang}/mcp/${p}"`);
      expect(html).toContain(`href="/${lang}/mcp"`);
    }
  });
  it("has the same shape in all three languages", () => {
    const n = (l: "en" | "ku" | "ar") => [CHROME[l].connectAi.clients.length, CHROME[l].connectAi.perms.length, CHROME[l].connectAi.rules.length, CHROME[l].connectAi.cannot.length, CHROME[l].connectAi.faq(pricingFacts()).length];
    expect(n("ku")).toEqual(n("en"));
    expect(n("ar")).toEqual(n("en"));
  });
  it("gives the FAQ real numbers and no leftover tokens or dinar amounts", () => {
    for (const l of SITE_LANGS) {
      const text = JSON.stringify(CHROME[l].connectAi.faq(pricingFacts()));
      expect(text, l).not.toMatch(/undefined|NaN|\{\w+\}/);
      expect(text, l).not.toMatch(/IQD|دینار|دينار/);
    }
  });
  it("puts the 'Available in the Claude Directory' badge on /connect-ai, /mcp and the home page in all 3 languages", async () => {
    expect(CLAUDE_DIRECTORY_URL).toBe("https://claude.ai/directory/connectors/gituas");
    for (const lang of SITE_LANGS) {
      const d = CHROME[lang].connectAi.directory;
      for (const v of [d.label, d.note, d.cta]) expect(v.trim(), lang).not.toBe("");
      const pages: [string, string][] = [
        [`/${lang}/connect-ai`, await render(lang)],
        [`/${lang}/mcp`, renderToStaticMarkup(await McpHubPage({ params: Promise.resolve({ lang }) }))],
        [`/${lang}`, renderToStaticMarkup(await SiteHome({ params: Promise.resolve({ lang }) }))],
      ];
      for (const [path, html] of pages) {
        const links = directoryLinks(html);
        expect(links.length, path).toBeGreaterThan(0);
        for (const a of links) {
          expect(a, path).toContain('target="_blank"');
          expect(a, path).toMatch(/rel="[^"]*\bnoopener\b[^"]*"/);
        }
      }
      // On the connect page the badge is the first call to action, above the manual steps.
      const html = pages[0][1];
      expect(html).toContain(d.cta);
      expect(html.indexOf(CLAUDE_DIRECTORY_URL), lang).toBeLessThan(html.indexOf(`>${CHROME[lang].connectAi.clientsTitle}<`));
    }
    // Kurdish and Arabic are their own words, not the English copied over.
    expect(CHROME.ku.connectAi.directory.cta).not.toBe(CHROME.en.connectAi.directory.cta);
    expect(CHROME.ar.connectAi.directory.cta).not.toBe(CHROME.en.connectAi.directory.cta);
  });
  it("links the Official MCP Registry, Glama, LobeHub and MCP Hunter in one small line on /connect-ai and /mcp in all 3 languages", async () => {
    expect(MCP_REGISTRY_URL).toBe("https://registry.modelcontextprotocol.io/?q=com.gituas");
    expect(GLAMA_URL).toBe("https://glama.ai/mcp/connectors/com.gituas/gituas");
    expect(LOBEHUB_URL).toBe("https://lobehub.com/mcp/gituas");
    expect(MCP_HUNTER_URL).toBe("https://mcp-hunter.com/");
    expect(CHROME.en.connectAi.alsoListed).toBe("Also listed in:");
    expect(new Set(SITE_LANGS.map((l) => CHROME[l].connectAi.alsoListed)).size).toBe(SITE_LANGS.length);
    for (const lang of SITE_LANGS) {
      for (const html of [await render(lang), renderToStaticMarkup(await McpHubPage({ params: Promise.resolve({ lang }) }))]) {
        expect(html, lang).toContain(CHROME[lang].connectAi.alsoListed);
        for (const url of [MCP_REGISTRY_URL, GLAMA_URL, LOBEHUB_URL, MCP_HUNTER_URL]) expect(html, lang).toContain(`<a href="${url}" target="_blank" rel="noopener">`);
      }
    }
  });
  it("names the Claude Directory listing in llms.txt, llms-full.txt, the software node and the setup doc", () => {
    for (const text of [llmsTxt(), llmsFullTxt()]) expect(text).toContain(CLAUDE_DIRECTORY_URL);
    for (const lang of SITE_LANGS) expect((softwareApplication(lang, landingFor(lang), pricingFacts()) as { sameAs?: string[] }).sameAs, lang).toContain(CLAUDE_DIRECTORY_URL);
    expect(readFileSync("docs/mcp/SETUP.md", "utf8")).toContain(CLAUDE_DIRECTORY_URL);
  });
  it("contains no real-looking secrets", () => {
    for (const f of ["docs/mcp/GITUAS-SKILL.md", "docs/mcp/SETUP.md"]) expect(readFileSync(f, "utf8")).not.toMatch(/\bg[ak][tk]?_[A-Za-z0-9]{16,}/);
  });
});
