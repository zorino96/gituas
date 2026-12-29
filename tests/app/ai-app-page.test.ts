import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// What "Your AI app" shows: the three steps (only the current one open), the rules, scheduled posts and counts once they hold
// something, in three languages; staff read it without buttons.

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
import { dict } from "@/lib/i18n";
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
const STEP = /<details class="gm-card gm-step[^"]*"( open="")? data-done="(true|false)"/g;
const opened = (html: string) => (html.match(STEP) ?? []).map((s) => s.includes(' open=""'));
/** A shop made a minute ago: nothing connected, nothing asked, nothing in the blocks below. */
const fresh = (over: Partial<AiAppData> = {}) =>
  data({
    ticks: { account: false, added: false, used: false },
    connected: [],
    accounts: {
      connections: (["META_FACEBOOK", "META_INSTAGRAM", "TIKTOK", "YOUTUBE"] as const).map((provider) => ({ provider, label: `L:${provider}`, note: "n", connected: false, accounts: [] })),
      waNumber: null,
      telegram: { connected: false, username: "", state: "off" },
    } as never,
    rules: [],
    scheduled: [],
    plan: { plan: "Free", unlimited: false, buckets: { post: { limit: 20, used: 0, left: 20 }, reply: { limit: 100, used: 0, left: 100 }, message: { limit: 50, used: 0, left: 50 } }, restartsOn: null, paidUntil: null } as never,
    apps: [],
    ...over,
  });
const sections = (html: string) => (html.match(/<section aria-label="[^"]*"/g) ?? []).map((s) => s.slice(21, -1));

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

  it("opens only the step to do now; the other two are one line each", () => {
    expect(opened(page(fresh()))).toEqual([true, false, false]);
    expect(opened(page(data()))).toEqual([false, true, false]);
    expect(opened(page(data({ ticks: { account: true, added: true, used: false } })))).toEqual([false, false, true]);
    // ticked out of order: the first one not done is still the current one
    expect(opened(page(data({ ticks: { account: false, added: true, used: false }, connected: [] })))).toEqual([true, false, false]);
  });

  it("says in a done step's line what is done", () => {
    for (const lang of LANGS) {
      const html = page(data({ ticks: { account: true, added: true, used: false } }), lang);
      const line = (i: number) => html.split("<summary>")[i].split("</summary>")[0];
      expect(line(1), lang).toContain("<small>");
      expect(line(2), lang).toContain(esc(AI_APP_WORDS[lang].step1Connected("Claude")));
    }
  });

  it("folds all three to one line when all are done", () => {
    const html = page(data({ ticks: { account: true, added: true, used: true } }));
    expect(html).toContain(esc(AI_APP_WORDS.en.allDone));
    expect(html).not.toContain(`aria-label="${AI_APP_WORDS.en.stepsTitle}"`);
    expect(html.indexOf(esc(AI_APP_WORDS.en.allDone))).toBeLessThan(html.indexOf(AI_APP_WORDS.en.step1));
  });

  it("gives a phone one way, and a computer Claude first with the other apps behind one line", () => {
    for (const lang of LANGS) {
      const w = AI_APP_WORDS[lang];
      const html = page(data(), lang);
      const phone = html.slice(html.indexOf('class="gm-phone-only"'), html.indexOf('class="gm-desk-only"'));
      expect(phone, lang).toContain(esc(w.openClaude));
      expect(phone.match(/<li>/g), lang).toHaveLength(3);
      for (const line of w.claudeSteps) expect(phone, lang).toContain(`<span>${esc(line)}</span>`);
      expect(phone, lang).toContain(esc(w.onComputer));
      expect(phone, lang).not.toContain("<bdi>");
      expect(phone.match(/<a /g), lang).toHaveLength(1);
    }
    const html = page(data());
    const w = AI_APP_WORDS.en;
    const desk = html.slice(html.indexOf('class="gm-desk-only"'));
    expect(desk.indexOf("<bdi>Claude</bdi>")).toBeLessThan(desk.indexOf(w.anotherApp));
    expect(desk.indexOf("ChatGPT")).toBeGreaterThan(desk.indexOf(w.anotherApp));
    expect(desk).toContain(MCP_URL);
  });

  it("puts TikTok, YouTube and Telegram behind More accounts until one of them is connected", () => {
    const w = AI_APP_WORDS.en;
    const html = page(fresh());
    const fold = html.indexOf(w.moreAccounts);
    expect(fold).toBeGreaterThan(0);
    for (const first of ["L:META_FACEBOOK", "L:META_INSTAGRAM", "/app/whatsapp"]) expect(html.indexOf(first), first).toBeLessThan(fold);
    for (const later of ["L:TIKTOK", "L:YOUTUBE"]) expect(html.lastIndexOf(later), later).toBeGreaterThan(fold);
    // the box Meta's review reads stays above the buttons
    expect(html.indexOf(esc(dict("en").settings.authorityAck))).toBeLessThan(html.indexOf("L:META_FACEBOOK"));
    const d = fresh();
    d.accounts!.connections[3] = { ...d.accounts!.connections[3], connected: true };
    expect(page(d)).not.toContain(w.moreAccounts);
    expect(page(fresh({ accounts: { ...fresh().accounts!, telegram: { connected: true, username: "shop_bot", state: "ok" } as never } }))).not.toContain(w.moreAccounts);
  });

  it("shows three sentences and keeps the rest behind More ideas", () => {
    for (const lang of LANGS) {
      const html = page(data({ ticks: { account: true, added: true, used: false } }), lang);
      const more = html.indexOf(esc(AI_APP_WORDS[lang].moreIdeas));
      requestsFor(["IG"], lang).forEach((q, i) => expect(html.indexOf(esc(q)) < more, `${lang} ${i}`).toBe(i < 3));
    }
    // the first one gives a result at once, never a question about the plan
    expect(AI_APP_WORDS.en.requests.IG[0]).toBe("How did my last 5 Instagram posts do?");
    for (const list of Object.values(AI_APP_WORDS.en.requests)) expect(list[0]).not.toMatch(/plan/i);
  });

  it("shows a new shop one thing to do: empty blocks are one line of links until the steps are done", () => {
    const w = AI_APP_WORDS.en;
    const html = page(fresh());
    expect(sections(html)).toEqual([w.stepsTitle]);
    expect(html).toContain(esc(w.alsoHere));
    for (const href of ["/app/automation", "/app/publish", "/app/billing", "/app/settings"]) expect(html, href).toContain(`href="${href}"`);
    // a block that holds something is shown, and leaves the line
    const some = page(fresh({ scheduled: data().scheduled, apps: data().apps }));
    expect(sections(some)).toEqual([w.stepsTitle, w.scheduledTitle, mcpWords("en").settings.connectedApps]);
    expect(some).not.toContain('href="/app/publish"');
    expect(sections(page(fresh({ rules: data().rules })))).toEqual([w.stepsTitle, w.rulesTitle]);
    expect(sections(page(fresh({ plan: data().plan })))).toEqual([w.stepsTitle, w.monthTitle]);
  });

  it("shows every block once the steps are done, rules first with a sentence to copy", () => {
    const w = AI_APP_WORDS.en;
    const done = { account: true, added: true, used: true };
    const html = page(fresh({ ticks: done, connected: ["IG"] }));
    expect(sections(html)).toEqual([w.rulesTitle, w.scheduledTitle, w.monthTitle, mcpWords("en").settings.connectedApps]);
    expect(html).not.toContain(esc(w.alsoHere));
    const withRules = page(data({ ticks: done }));
    expect(withRules).toContain(esc(w.ruleAnother));
    expect(withRules).toContain(esc(w.requests.IG[1]));
  });

  it("shows the rules with Pause and Resume, the scheduled post with Cancel and the month's counts", () => {
    const w = AI_APP_WORDS.en;
    const html = page(data());
    for (const s of ["When someone asks the price, send it.", w.ruleOn, w.rulePaused, w.ruleRuns("4"), w.pause, w.resume, w.ruleFreeLimit("3", "30"), "New bags", w.cancel, w.of("2", "20"), w.seeMcp]) expect(html, s).toContain(esc(s));
    expect(html).toContain('href="/app/billing"');
  });

  it("says one sentence to say to Claude when there is no rule", () => {
    const html = page(data({ rules: [], ticks: { account: true, added: true, used: true } }));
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
