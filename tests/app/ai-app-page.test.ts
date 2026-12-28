import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// What "Your AI app" shows: the three steps and their ticks, the rules, scheduled posts and counts, in three languages; staff read
// it without buttons.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => "/app/mcp" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/app/app/actions", () => ({ disconnectAccountAction: async () => ({ ok: true }) }));
vi.mock("@/app/app/whatsapp/actions", () => ({ disconnectWhatsAppAction: async () => ({ ok: true }) }));
vi.mock("@/app/app/telegram/settings-row", () => ({ TelegramSettingsRow: () => null }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ cancelScheduledAction: async () => ({ ok: true }) }));
vi.mock("@/app/app/mcp/actions", () => ({ pauseRuleAction: async () => ({ ok: true }), resumeRuleAction: async () => ({ ok: true }), checkResumeRuleAction: async () => ({ ok: true, lines: [] }) }));

import type { AiAppData } from "@/app/app/mcp/load";
import { AiAppView } from "@/app/app/mcp/view";
import { LangProvider } from "@/lib/i18n/client";
import { AI_APP_WORDS } from "@/lib/i18n/ai-app-words";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { MCP_URL } from "@/lib/mcp/connect-links";
import { requestsFor } from "@/lib/workspace/ai-app";

const LANGS = ["ckb", "ar", "en"] as const;
type Lang = (typeof LANGS)[number];

const data = (over: Partial<AiAppData> = {}): AiAppData => ({
  canConfigure: true,
  canBill: true,
  ticks: { account: true, added: false, used: false },
  connected: ["IG"],
  accounts: { connections: [{ provider: "META_INSTAGRAM", label: "Instagram", note: "n", connected: true, accounts: [] }] as never, waNumber: null, telegram: null },
  rules: [
    { id: "r1", name: "Price", sentence: "When someone asks the price, send it.", shop: "", state: "on", runs: 4, silent: false },
    { id: "r2", name: "Hours", sentence: "Send the hours.", shop: "", state: "paused", runs: 0, silent: false },
  ],
  testMode: false,
  freeRules: { posts: 3, days: 30 },
  scheduled: [{ id: "p1", runAt: "2027-01-02T16:00:00.000Z", caption: "New bags", targets: ["IG"], status: "PENDING", lastError: null }],
  plan: { plan: "Free", unlimited: false, buckets: { post: { limit: 20, used: 2, left: 18 }, reply: { limit: 100, used: 5, left: 95 }, message: { limit: 50, used: 1, left: 49 } }, restartsOn: "2027-02-01", paidUntil: null } as never,
  apps: [{ clientId: "c1", name: "Claude", lastUsedAt: null }],
  zone: "Asia/Baghdad",
  ...over,
});
const page = (d: AiAppData, lang: Lang = "en") => renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(AiAppView, { data: d }) } as never));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const buttons = (html: string) => (html.match(/<button/g) ?? []).length;

describe("Your AI app", () => {
  it("has its parts from the steps to the connected apps, in each language", () => {
    for (const lang of LANGS) {
      const w = AI_APP_WORDS[lang];
      const html = page(data(), lang);
      const order = [w.title, w.step1, w.step2, w.step3, w.rulesTitle, w.scheduledTitle, w.monthTitle].map((s) => html.indexOf(esc(s)));
      expect(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `${lang} ${order}`).toBe(true);
      expect(html).toContain("MCP");
      for (const q of requestsFor(["IG"], lang)) expect(html).toContain(esc(q));
      expect(html).toContain("Claude");
    }
  });

  it("opens the steps still to do and keeps the done one folded", () => {
    const html = page(data());
    expect(html.match(/<details class="gm-card gm-step[^"]*"( open="")? data-done="(true|false)"/g)).toEqual([
      '<details class="gm-card gm-step done" data-done="true"',
      '<details class="gm-card gm-step" open="" data-done="false"',
      '<details class="gm-card gm-step" open="" data-done="false"',
    ]);
  });

  it("folds all three to one line when all are done", () => {
    const html = page(data({ ticks: { account: true, added: true, used: true } }));
    expect(html).toContain(esc(AI_APP_WORDS.en.allDone));
    expect(html).not.toContain(`aria-label="${AI_APP_WORDS.en.stepsTitle}"`);
    expect(html.indexOf(esc(AI_APP_WORDS.en.allDone))).toBeLessThan(html.indexOf(AI_APP_WORDS.en.step1));
  });

  it("offers Claude first, the other apps behind one line, and a way on for a phone", () => {
    const html = page(data());
    const w = AI_APP_WORDS.en;
    expect(html).toContain(w.anotherApp);
    expect(html.indexOf("<bdi>Claude</bdi>")).toBeLessThan(html.indexOf(w.anotherApp));
    expect(html.indexOf("ChatGPT")).toBeGreaterThan(html.indexOf(w.anotherApp));
    for (const s of [w.openClaude, w.copyAddress, w.copyLink, w.phoneNote, MCP_URL]) expect(html).toContain(esc(s));
  });

  it("shows the rules with Pause and Resume, the scheduled post with Cancel and the month's counts", () => {
    const w = AI_APP_WORDS.en;
    const html = page(data());
    for (const s of ["When someone asks the price, send it.", w.ruleOn, w.rulePaused, w.ruleRuns("4"), w.pause, w.resume, w.ruleFreeLimit("3", "30"), "New bags", w.cancel, w.of("2", "20"), w.seeMcp]) expect(html, s).toContain(esc(s));
    expect(html).toContain('href="/app/billing"');
  });

  it("says one sentence to say to Claude when there is no rule", () => {
    const html = page(data({ rules: [] }));
    expect(html).toContain(esc(AI_APP_WORDS.en.rulesNone));
    expect(html).toContain(esc(AI_APP_WORDS.en.requests.IG[1]));
  });

  it("writes the counts in the language's digits", () => {
    expect(page(data(), "ckb")).toContain(AI_APP_WORDS.ckb.of("٢", "٢٠"));
    expect(page(data(), "ar")).toContain(AI_APP_WORDS.ar.of("٢", "٢٠"));
  });

  it("gives staff the page without a single button, connect link or upgrade", () => {
    const html = page(data({ canConfigure: false, canBill: false, accounts: null }));
    expect(buttons(html)).toBe(0);
    expect(html).not.toContain("/api/oauth/");
    expect(html).not.toContain('href="/app/billing"');
    expect(html).not.toContain("claude.ai/plugins");
    expect(html).not.toContain('href="/app/settings"');
    expect(html).toContain(esc(AI_APP_WORDS.en.staffSteps));
    expect(html).toContain("When someone asks the price, send it.");
    expect(html).toContain("New bags");
    // which AI apps are connected is the owner's and the admins' to see, as in Settings
    expect(html).not.toContain(`aria-label="${mcpWords("en").settings.connectedApps}"`);
    expect(page(data())).toContain(`aria-label="${mcpWords("en").settings.connectedApps}"`);
  });
});
