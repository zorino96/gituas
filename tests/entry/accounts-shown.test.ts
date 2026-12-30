import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Entry audit E7, E8, E9: expired accounts stay visible, the notes carry a reconnect button, the chooser ticks no new Page.

const h = vi.hoisted(() => ({ connected: [] as string[] }));
vi.mock("@/app/app/data", () => ({
  loadConnections: async () => ({ META_FACEBOOK: { connected: false }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } }),
  loadAccountLists: async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
  loadTikTokAds: async () => [],
}));
vi.mock("@/lib/platform/tiktok-soon", () => ({ tiktokConnectSoon: async () => false }));
vi.mock("@/lib/db", () => ({
  db: { oAuthCredential: { findMany: async () => [{ provider: "META_INSTAGRAM", providerAccountId: "ig9", providerAccountName: "@old", avatarUrl: null }] } },
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/app/app/app.css", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/connect/facebook/actions", () => ({ choosePageAction: vi.fn(), cancelPageChoiceAction: vi.fn() }));
vi.mock("@/app/connect/facebook/submit-button", () => ({ ConnectButton: () => null }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en", dirOf: () => "ltr" };
});
vi.mock("@/lib/oauth/flow", () => ({
  loadPageChoice: async () => ({ redirectTo: "/app/settings", pages: [{ id: "p1", name: "First" }, { id: "p2", name: "Connected" }] }),
  pageChoiceRoom: async () => ({ cap: 2, connected: h.connected }),
}));

import ChooseFacebookPage from "@/app/connect/facebook/page";
import { loadAccountsBlock } from "@/app/app/settings/accounts-data";
import { GapNotes } from "@/app/connect/gap-notes";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";

describe("an account whose permission ran out", () => {
  it("is listed as expired, so it can be connected again or removed", async () => {
    const block = await loadAccountsBlock({ id: "t1", kind: "OPERATOR", role: "OWNER" } as never, "en");
    expect(block.connections[1]).toMatchObject({ accounts: [], expired: [{ id: "ig9", name: "@old" }] });
  });
});

describe("the notes of a connect", () => {
  const gap = { provider: "META_FACEBOOK", accountId: "p1", name: "Moon", missing: ["messages" as const], notSubscribed: true, movedAway: false, movedHere: false, otherAdAccounts: 0 };
  it("say what is missing and give the button back, in all three languages", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const html = renderToStaticMarkup(createElement(GapNotes, { gaps: [gap], lang, next: "/app/settings" }));
      expect(html).toContain(ENTRY_WORDS[lang].notSubscribed);
      expect(html).toContain("/api/oauth/meta_facebook/start?next=%2Fapp%2Fsettings");
    }
  });
});

describe("the Page chooser", () => {
  const ticked = async () => {
    const html = renderToStaticMarkup(await ChooseFacebookPage({ searchParams: Promise.resolve({ c: "c1" }) }));
    return [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map((x) => x[0].includes("checked"));
  };
  it("ticks no new Page by itself, only those already connected", async () => {
    expect(await ticked()).toEqual([false, false]);
    h.connected = ["p2"];
    expect(await ticked()).toEqual([false, true]);
  });
});

describe("the Page chooser with nothing ticked", () => {
  it("asks to tick a Page instead of saying that connecting failed", async () => {
    const { en } = await import("@/lib/i18n/en");
    const html = renderToStaticMarkup(await ChooseFacebookPage({ searchParams: Promise.resolve({ c: "c1", error: "pick" }) }));
    expect(html).not.toContain(en.connectFacebook.error);
  });
});
