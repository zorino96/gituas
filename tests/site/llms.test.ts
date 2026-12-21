import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { publicTools } from "@/lib/mcp/catalog";
import { MCP_SCOPES } from "@/lib/mcp/tokens";
import { CHROME } from "@/lib/site/chrome";
import { guideSlugs } from "@/lib/site/content";
import { siteUrl } from "@/lib/site/langs";
import { lastReviewed, llmsFullTxt, llmsTxt } from "@/lib/site/llms";
import { SITE_PAGES } from "@/lib/site/pages";
import { mcpRows, planRows } from "@/lib/site/pricing";

const short = llmsTxt();
const full = llmsFullTxt();

describe("llms.txt", () => {
  it("names the six platforms in its first paragraphs", () => {
    const head = short.split("## Main pages")[0];
    for (const p of ["Facebook", "Instagram", "TikTok", "YouTube", "WhatsApp", "Telegram"]) expect(head).toContain(p);
  });

  it("lists every registered page in its main pages, generated from the registry", () => {
    const main = short.split("## Main pages")[1].split("\n## ")[0];
    for (const p of SITE_PAGES) expect(main, p.path).toContain(`(${siteUrl("en", p.path)})`);
    for (const slug of guideSlugs()) expect(short).toContain(siteUrl("en", `/guides/${slug}`));
  });

  it("says when the content was last reviewed, from the registry and the guides", () => {
    const [y, m, d] = lastReviewed().split("-").map(Number);
    const month = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
    expect(short).toContain(`Content last reviewed ${d} ${month} ${y}`);
  });

  it("has an MCP server section with the address, sign-in, scopes, plan and tools", () => {
    for (const text of [short, full]) {
      expect(text).toContain("## MCP server");
      expect(text).toContain("https://gituas.com/mcp");
      expect(text).toContain("OAuth 2.1");
      for (const s of MCP_SCOPES) expect(text).toContain(s);
      expect(text).toContain(siteUrl("en", "/connect-ai"));
    }
    const free = mcpRows()[0];
    const unl = mcpRows()[1];
    expect(short).toContain(`${free.writesPerMonth} posts, ${free.repliesPerMonth} comment replies and ${free.messagesPerMonth} messages a month`);
    expect(short).toContain(`MCP Unlimited: ${unl.price} US dollars per month`);
    const included = planRows().filter((r) => r.mcpUnlimited).map((r) => r.plan);
    expect(included.length).toBeGreaterThan(0);
    expect(short).toMatch(/included in Pro and Max/);
  });

  it("links the MCP overview only once the website registers it", () => {
    expect(short.includes(siteUrl("en", "/mcp"))).toBe(SITE_PAGES.some((p) => p.path === "/mcp"));
  });
});

describe("llms-full.txt", () => {
  it("lists every MCP tool the server registers, with its platform heading", () => {
    for (const t of publicTools()) expect(full, t.name).toContain(`\`${t.name}\``);
    for (const h of ["### Facebook", "### Instagram", "### WhatsApp", "### TikTok", "### YouTube"]) expect(full).toContain(h);
    expect(full).toContain(`${publicTools().length} tools, by platform`);
  });

  it("carries the connect-your-AI-app section", () => {
    expect(full).toContain(`## ${CHROME.en.connectAi.title}`);
    expect(full).toContain(`Source: ${siteUrl("en", "/connect-ai")}`);
  });
});

describe("prices in llms files", () => {
  it("are US dollars only: no dinar, no rate, no other currency sign next to a number", () => {
    for (const text of [short, full]) {
      const lines = text.split(/\r?\n/).filter((l) => /US dollars|per month|Top-up pack|^- (Free|Basic|Pro|Max|MCP)/.test(l));
      expect(lines.join("\n")).not.toMatch(/IQD|dinar|دینار|دينار|€|£|\bEUR\b|\bGBP\b/i);
      const mcp = text.split("## MCP server")[1].split("\n## ")[0].split("\n---")[0];
      expect(mcp).not.toMatch(/IQD|dinar|دینار|دينار|€|£/i);
      for (const m of mcp.matchAll(/(\d[\d,.]*)\s+(US dollars|dollars)/g)) expect(Number(m[1])).toBe(mcpRows()[1].price);
    }
  });
});

describe("llms-full.txt: every page's answers", () => {
  it("carries the feature, comparison, facts, MCP platform and answer pages with their questions", async () => {
    const { answerFor, answerSlugs, compareFor, compareSlugs, factsFor, featureFor, featureSlugs, mcpPlatformFor } = await import("@/lib/site/content");
    const { AEO_KEYS, aeoFor } = await import("@/lib/site/aeo");
    const { SITE_PLATFORMS } = await import("@/lib/site/langs");
    for (const slug of featureSlugs()) {
      expect(full).toContain(siteUrl("en", `/features/${slug}`));
      for (const q of featureFor("en", slug)!.faq) expect(full).toContain(q.q);
    }
    for (const slug of compareSlugs()) {
      expect(full).toContain(siteUrl("en", `/compare/${slug}`));
      for (const q of compareFor("en", slug)!.faq) expect(full).toContain(q.q);
    }
    expect(full).toContain(siteUrl("en", "/facts"));
    for (const q of factsFor("en", publicTools().length).faq) expect(full).toContain(q.q);
    for (const p of SITE_PLATFORMS) {
      expect(full).toContain(siteUrl("en", `/mcp/${p}`));
      for (const q of mcpPlatformFor("en", p).faq) expect(full).toContain(q.q);
    }
    for (const slug of answerSlugs()) {
      expect(full).toContain(siteUrl("en", `/answers/${slug}`));
      for (const q of answerFor("en", slug, publicTools().length)!.faq) expect(full).toContain(q.q);
    }
    for (const key of AEO_KEYS) for (const b of aeoFor("en", key).blocks) expect(full, `${key}#${b.id}`).toContain(`### ${b.q}\n\n${b.a}`);
  });

  it("lists the new pages in llms.txt's main pages and leaves no unresolved token", () => {
    for (const path of ["/features/kurdish-arabic-replies", "/features/schedule-posts", "/answers/messaging-windows", "/answers/connect-accounts"] as const) expect(short).toContain(`(${siteUrl("en", path)})`);
    expect(full).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}/);
    expect(short).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}/);
  });
});
