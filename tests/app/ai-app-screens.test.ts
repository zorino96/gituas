import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The plan page leads with the card of MCP Unlimited, every other plan after it; and a new chat never shows our quiet card beside
// a card that asks for something first, and never takes the offer of the other platforms away.

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/assistant", useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/app/app/billing/actions", () => ({ startAiCheckoutAction: vi.fn(), startShopCheckoutAction: vi.fn() }));
vi.mock("@/app/app/lang-actions", () => ({ setLangAction: async () => undefined }));
vi.mock("@/app/app/video/actions", () => ({ videoJobStatusAction: async () => null }));

import { ChatScreen } from "@/app/app/assistant/chat-screen";
import { AiBilling, type AiBillingView } from "@/app/app/billing/ai-billing";
import { topUpUnits, planUnits } from "@/lib/billing/units";
import { en } from "@/lib/i18n/en";
import { LangProvider } from "@/lib/i18n/client";

const html = (node: React.ReactNode, lang: "en" | "ckb" | "ar" = "en") => renderToStaticMarkup(createElement(LangProvider, { lang, children: node } as never));

describe("the plan page", () => {
  const view: AiBillingView = {
    configured: true, env: "live", result: null, aiPlan: "BASIC", aiPaidUntil: null, aiCovered: false, mcpPlan: null, mcpUsd: 10, mcpPaidUntil: null,
    mcpUnlimited: false, mcpFromAiPlan: false, mcpUsedThisMonth: 1, mcpFreeLimit: 30, mcpRepliesUsedThisMonth: 0, mcpRepliesFreeLimit: 100, mcpMessagesUsedThisMonth: 0, mcpMessagesFreeLimit: 100,
    allowance: { usedUsd: 0, totalUsd: 4, creditUsd: 0, perPayment: true },
    leftUnits: planUnits(4, 0), creditUnits: topUpUnits(0), perDollar: topUpUnits(1),
    plans: [{ code: "PRO", aiUsd: 8, units: planUnits(8), opusUsd: 0, accounts: 5, mcp: true, models: [], chats: 100 }],
  };

  it("has the MCP card first and highlighted, and the other plans below it", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const out = html(createElement(AiBilling, { view }), lang);
      expect(out.indexOf("gm-plan-mcp"), lang).toBeGreaterThan(-1);
      expect(out.indexOf("gm-plan-mcp")).toBeLessThan(out.indexOf("gm-target"));
    }
    const out = html(createElement(AiBilling, { view }));
    const a = en.aiPlan;
    expect(out.indexOf(a.mcpTitle)).toBeLessThan(out.indexOf(a.title));
    expect(out.indexOf(a.topUp)).toBeGreaterThan(out.indexOf(a.title));
  });
});

describe("a new chat", () => {
  const all = { facebook: true, instagram: true, tiktok: false, youtube: false, whatsapp: false };
  const chat = (over: Record<string, unknown>) =>
    html(createElement(ChatScreen, { workspaceId: "w1", thread: null, initialMessages: [], remaining: null, support: { url: "https://example.test", display: "+0" }, note: createElement("p", null, "AI-NOTE"), ...over } as never));
  const cards = (out: string) => ({ ours: out.includes("AI-NOTE"), connect: out.includes('class="ch-connect"'), first: out.includes("/api/oauth/") });

  it("adds our card once the Page and Instagram are connected, above the offer of the others, which stays", () => {
    const out = chat({ connections: all });
    expect(cards(out)).toMatchObject({ ours: true, connect: true });
    expect(out.indexOf("AI-NOTE")).toBeLessThan(out.indexOf('class="ch-connect"'));
    expect(cards(chat({ connections: { ...all, tiktok: true, youtube: true } }))).toMatchObject({ ours: true, connect: false });
  });

  it("keeps the connect card, without ours, while one of them is missing or a connect just finished", () => {
    expect(cards(chat({ connections: { ...all, instagram: false } }))).toMatchObject({ ours: false, connect: true });
    expect(cards(chat({ connections: all, justConnected: true }))).toMatchObject({ ours: false, connect: true });
    expect(cards(chat({ connections: { ...all, facebook: false, instagram: false } }))).toMatchObject({ ours: false, first: true });
  });

  it("is as before for a page with no card of ours", () => {
    expect(cards(chat({ connections: all, note: undefined }))).toMatchObject({ ours: false, connect: true });
  });
});
