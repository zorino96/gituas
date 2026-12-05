import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// While TikTok still reviews the new login (TIKTOK_SANDBOX=1), the connect screens show the coming-soon words instead of a link,
// and the connect actions answer "soon" without using a link up. Other platforms and sandbox workspaces are untouched.

const h = vi.hoisted(() => ({ soon: true, redirected: [] as string[], peek: vi.fn(), consume: vi.fn() }));
vi.mock("@/lib/platform/tiktok-soon", () => ({ tiktokConnectSoon: async () => h.soon }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { h.redirected.push(to); throw new Error("NEXT_REDIRECT"); },
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
}));
vi.mock("@/app/app/data", () => ({ rememberWorkspace: async () => undefined }));
vi.mock("@/lib/db", () => ({ db: { membership: { findFirst: async () => ({ role: "OWNER", tenant: { kind: "MERCHANT" } }) } } }));
vi.mock("@/lib/mcp/links", () => ({ peekLink: h.peek, consumeLink: h.consume }));

import { continueConnectAction } from "@/app/mcp-link/connect/actions";
import { ConnectCard } from "@/app/app/assistant/chat-connect";
import { LangProvider } from "@/lib/i18n/client";
import { SOON_TEXT } from "@/lib/platform/coming-soon";
import type { Lang } from "@/lib/i18n/lang";

const card = (lang: Lang, tiktokSoon: boolean) =>
  renderToStaticMarkup(
    createElement(LangProvider, { lang, children: null }, createElement(ConnectCard, { connections: { facebook: true, instagram: true, tiktok: false, youtube: true, tiktokSoon }, justConnected: false })),
  );

beforeEach(() => {
  h.soon = true;
  h.redirected.length = 0;
  h.peek.mockReset();
  h.consume.mockReset();
});

describe("chat connect card", () => {
  for (const lang of ["ckb", "ar", "en"] as const) {
    it(`${lang}: soon shows the coming-soon chip, not the link`, () => {
      const html = card(lang, true);
      expect(html).toContain('data-soon="tiktok"');
      expect(html).toContain(SOON_TEXT.tiktok_connect[lang].soon.replace(/'/g, "&#x27;"));
      expect(html).not.toContain("/api/oauth/tiktok/start");
    });
  }
  it("not soon keeps the link", () => {
    const html = card("en", false);
    expect(html).toContain("/api/oauth/tiktok/start");
    expect(html).not.toContain('data-soon="tiktok"');
  });
});

describe("connect hub action", () => {
  const link = { ok: true, link: { tenantId: "t1", payload: {} } };
  it("hub TikTok while soon: not ok, flagged soon, nothing started", async () => {
    h.peek.mockResolvedValue(link);
    expect(await continueConnectAction("tok", "tiktok")).toEqual({ ok: false, soon: true });
    expect(h.redirected).toEqual([]);
  });
  it("hub TikTok when not soon starts the connect", async () => {
    h.soon = false;
    h.peek.mockResolvedValue(link);
    await expect(continueConnectAction("tok", "tiktok")).rejects.toThrow("NEXT_REDIRECT");
    expect(h.redirected[0]).toContain("/api/oauth/tiktok/start");
  });
  it("hub YouTube while TikTok is soon still starts", async () => {
    h.peek.mockResolvedValue(link);
    await expect(continueConnectAction("tok", "youtube")).rejects.toThrow("NEXT_REDIRECT");
    expect(h.redirected[0]).toContain("/api/oauth/youtube/start");
  });
  it("single TikTok link while soon is not used up", async () => {
    h.peek.mockResolvedValue({ ok: true, link: { tenantId: "t1", payload: { platform: "tiktok" } } });
    expect(await continueConnectAction("tok")).toEqual({ ok: false, soon: true });
    expect(h.consume).not.toHaveBeenCalled();
  });
});
