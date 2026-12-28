// The owner's order of 29 December 2026: the MCP server comes first on the home page, in the menu and on the pricing
// page, and nothing of the app is hidden or removed; it follows under "Also in Gituas".

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), usePathname: () => "/en" }));

import { SiteFrame } from "@/app/(site)/_components/site-frame";
import { LandingView, PricingView } from "@/app/(site)/_components/views";
import { landingFor } from "@/lib/site/content";
import { SITE_LANGS, SITE_PLATFORMS } from "@/lib/site/langs";
import { pricingFacts, RULE_POST_DAYS, SCHEDULE_DAYS } from "@/lib/site/pricing";

const inOrder = (html: string, marks: string[]) => {
  const at = marks.map((m) => html.indexOf(m));
  expect(at, marks.join(" ")).not.toContain(-1);
  expect([...at].sort((a, b) => a - b), marks.join(" ")).toEqual(at);
};

describe("the MCP server comes first", () => {
  it("on the home page: what to say, rules, platforms and the MCP plans, then the app's features and plans, then the questions", () => {
    for (const lang of SITE_LANGS) {
      const landing = landingFor(lang);
      const html = renderToStaticMarkup(createElement(LandingView, { lang, landing, facts: pricingFacts() }));
      inOrder(html, ['id="how"', 'id="say"', 'id="rules"', 'id="platforms"', 'id="mcp-plans"', 'id="features-h"', 'id="pricing"', 'id="audience"', 'id="market"', 'id="outside"', 'id="faq"']);
      inOrder(html, ['href="/signup?next=/app"', `href="/${lang}/mcp"`]);
      for (const plan of ["MCP_FREE", "MCP_UNLIMITED", "FREE", "BASIC", "PRO", "MAX"]) expect(html, `${lang} ${plan}`).toContain(`data-plan="${plan}"`);
      expect(html.indexOf(landing.mcpFaq[0].q.replace(/'/g, "&#x27;"))).toBeLessThan(html.indexOf(landing.faq[0].q.replace(/'/g, "&#x27;")));
    }
  });

  it("in the menu: MCP, then connecting, then the rest", () => {
    const html = renderToStaticMarkup(createElement(SiteFrame, { lang: "en", children: null }));
    const nav = html.slice(html.indexOf('class="site-nav"'), html.indexOf("</nav>"));
    inOrder(nav, ['href="/en/mcp"', 'href="/en/connect-ai"', 'href="/en#features"', 'href="/en/guides"', 'href="/en/pricing"', 'href="/en/about"']);
  });

  it("on the pricing page: Free and MCP Unlimited, then the four plans and the top-ups", () => {
    for (const lang of SITE_LANGS) {
      const html = renderToStaticMarkup(createElement(PricingView, { lang, facts: pricingFacts() }));
      inOrder(html, ['data-plan="MCP_FREE"', 'data-plan="MCP_UNLIMITED"', 'data-plan="FREE"', 'data-plan="BASIC"', 'data-plan="PRO"', 'data-plan="MAX"', 'id="compare-plans"']);
    }
  });

  it("lists all six platforms in the table", () => {
    for (const lang of SITE_LANGS) {
      const t = landingFor(lang).platforms;
      expect(t.rows.map((r) => r.id).sort(), lang).toEqual([...SITE_PLATFORMS].sort());
      for (const r of t.rows) expect(r.cells, `${lang} ${r.id}`).toHaveLength(t.columns.length - 1);
    }
  });

  it("claims nothing about rules, asking or AI cost that the product does not do", () => {
    const l = landingFor("en");
    // The sentences only: a key such as rulesUnlimited is not something a reader sees.
    const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Object.values(v as object).flatMap(strings));
    const text = strings([l.h1, l.lead, l.definition, l.steps, l.say, l.rules, l.platforms, l.plans, l.also, l.mcpFaq, l.closing]).join("\n").replace(/MCP Unlimited/g, "");
    expect(text).not.toMatch(/no AI cost|unlimited|24 hours|24\/7|AI employee|always ask|cheapest|the best|the only/i);
    expect(text).not.toMatch(/\{[A-Za-z]/);
  });

  it("states the same number of days as the database and the MCP server", () => {
    expect(readFileSync("prisma/schema.prisma", "utf8")).toMatch(new RegExp(`expiryDays\\s+Int\\s+@default\\(${RULE_POST_DAYS}\\)`));
    expect(readFileSync("src/lib/mcp/tools/writes.ts", "utf8")).toContain(`MAX_WHEN_MS = ${SCHEDULE_DAYS} * 24 * 3_600_000`);
  });
});
