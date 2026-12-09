import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import ConnectAiPage from "@/app/(site)/[lang]/connect-ai/page";
import { publicTools } from "@/lib/mcp/catalog";
import { CHROME } from "@/lib/site/chrome";
import { pricingFacts } from "@/lib/site/pricing";
import { MCP_PLATFORMS, SITE_LANGS } from "@/lib/site/langs";

const render = async (lang: string) => renderToStaticMarkup(await ConnectAiPage({ params: Promise.resolve({ lang }) }));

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
      for (const p of MCP_PLATFORMS) expect(html, `${lang}/${p}`).toContain(`href="/${lang}/mcp/${p}"`);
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
  it("contains no real-looking secrets", () => {
    for (const f of ["docs/mcp/GITUAS-SKILL.md", "docs/mcp/SETUP.md"]) expect(readFileSync(f, "utf8")).not.toMatch(/\bg[ak][tk]?_[A-Za-z0-9]{16,}/);
  });
});
