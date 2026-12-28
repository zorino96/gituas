import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// "Connect your accounts" on the consent page: each platform starts the existing connect and comes back to this very
// authorize request; the OAuth parameters (client, redirect address, state, PKCE challenge) never change on the way.

const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  role: "OWNER",
  kind: "MERCHANT",
  clientOk: true,
  redirected: [] as string[],
  remembered: [] as string[],
}));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { h.redirected.push(to); throw new Error("NEXT_REDIRECT"); },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("@/app/app/data", () => ({
  rememberWorkspace: async (id: string) => { h.remembered.push(id); },
  currentWorkspace: async () => ({ id: "t1" }),
  loadAccountLists: async (id: string) => ({
    META_FACEBOOK: id === "t1" ? [{ id: "p1", name: "Moon Shop", avatarUrl: null }] : [],
    META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: id === "t1" ? [{ id: "c1", name: "Moon TV", avatarUrl: null }] : [],
  }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    mcpClient: { findUnique: async () => (h.clientOk ? { name: "OpenCode", redirectUris: ["http://127.0.0.1:19876/mcp/oauth/callback"] } : null) },
    membership: { findFirst: async ({ where }: { where: { tenantId: string } }) => (where.tenantId === "t1" ? { role: h.role, tenant: { kind: h.kind } } : null) },
    store: { findMany: async () => [{ tenantId: "t1", name: "Shop", waDisplayPhone: "+964 750 000 0000" }] },
  },
}));
vi.mock("@/lib/shop/ensure-shop", () => ({ ensureShop: async () => "x" }));

import { chooseWorkspaceAction, startConnectAction } from "@/app/mcp-oauth/authorize/actions";
import { ConnectStep } from "@/app/mcp-oauth/authorize/connect-step";
import { ConsentForm } from "@/app/mcp-oauth/authorize/consent-form";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { authorizeReturnPath, connectStartHref } from "@/lib/mcp/consent";
import { consentConnections } from "@/lib/mcp/consent-connections";
import { pkceS256Challenge } from "@/lib/mcp/tokens";
import { oauthReturnTo, returnsToWorkspace } from "@/lib/oauth/return-to";

const challenge = pkceS256Challenge("v".repeat(50));
const sp = {
  client_id: "gc_x", redirect_uri: "http://127.0.0.1:19876/mcp/oauth/callback", code_challenge: challenge, scope: "read post",
  state: "s t&1=..x", resource: "https://gituas.com/mcp", response_type: "code", code_challenge_method: "S256",
};
const KEYS = Object.keys(sp) as (keyof typeof sp)[];

/** What the start route does with ?next=, then what the consent page receives as its search params. */
function viaStartRoute(href: string) {
  const next = new URL(href, "https://gituas.com").searchParams.get("next");
  const back = oauthReturnTo(next);
  return { back, params: new URL(back, "https://gituas.com").searchParams };
}

beforeEach(() => {
  h.userId = "u1"; h.role = "OWNER"; h.kind = "MERCHANT"; h.clientOk = true; h.redirected.length = 0; h.remembered.length = 0;
  process.env.MCP_ENABLED = "1"; delete process.env.MCP_TENANTS;
});

describe("return address validation (start route)", () => {
  it("allows the authorize page with its query and nothing else new", () => {
    const p = authorizeReturnPath(sp);
    expect(oauthReturnTo(p)).toBe(p);
    expect(oauthReturnTo("/app/assistant")).toBe("/app/assistant");
    expect(oauthReturnTo("/mcp-oauth/authorize")).toBe("/mcp-oauth/authorize");
  });
  it("refuses another host, a protocol-relative path, a look-alike path and dot tricks", () => {
    for (const bad of [
      "https://evil.example/mcp-oauth/authorize?x=1", "//evil.example/mcp-oauth/authorize", "/\\evil.example",
      "/mcp-oauth/authorized", "/mcp-oauth/authorize-evil?x=1", "/mcp-oauth/../x", "/mcp-oauth/authorize/../../x", "mcp-oauth/authorize", "",
    ]) {
      expect(oauthReturnTo(bad)).toBe("/app/settings");
    }
    expect(oauthReturnTo(null)).toBe("/app/settings");
  });
  it("treats the consent page as workspace-bound, like the apps, and the dashboard as not", () => {
    expect(returnsToWorkspace("/mcp-oauth/authorize?client_id=x")).toBe(true);
    expect(returnsToWorkspace("/app/assistant")).toBe(true);
    expect(returnsToWorkspace("/dashboard/x")).toBe(false);
    expect(returnsToWorkspace("/mcp-oauth/authorizeX")).toBe(false);
  });
});

describe("connect start address", () => {
  it("starts the existing connect and carries this exact authorize request as next", () => {
    const href = connectStartHref("facebook", sp)!;
    expect(href.startsWith("/api/oauth/meta_facebook/start?next=")).toBe(true);
    expect(connectStartHref("instagram", sp)).toContain("/api/oauth/meta_instagram/start?");
    expect(connectStartHref("tiktok", sp)).toContain("/api/oauth/tiktok/start?");
    expect(connectStartHref("youtube", sp)).toContain("/api/oauth/youtube/start?");
    expect(new URL(href, "https://gituas.com").searchParams.get("next")).toBe(authorizeReturnPath(sp));
  });
  it("keeps every OAuth parameter unchanged through the whole round trip, odd characters included", () => {
    const { back, params } = viaStartRoute(connectStartHref("tiktok", sp)!);
    expect(back.startsWith("/mcp-oauth/authorize?")).toBe(true);
    for (const k of KEYS) expect(params.get(k)).toBe(sp[k]);
    expect(params.get("code_challenge")).toBe(challenge);
  });
  it("adds ack=1 only when asked", () => {
    expect(connectStartHref("youtube", sp)).not.toContain("ack=1");
    expect(connectStartHref("youtube", sp, true)!.endsWith("&ack=1")).toBe(true);
  });
  it("refuses an unknown platform", () => {
    expect(connectStartHref("whatsapp", sp)).toBeNull();
    expect(connectStartHref("github", sp)).toBeNull();
    expect(connectStartHref("../x", sp)).toBeNull();
  });
  it("a foreign redirect_uri stays a parameter: the return address is still on this site", () => {
    const { back } = viaStartRoute(connectStartHref("facebook", { ...sp, redirect_uri: "https://evil.example/x" })!);
    expect(back.startsWith("/mcp-oauth/authorize?")).toBe(true);
    expect(new URL(back, "https://gituas.com").origin).toBe("https://gituas.com");
  });
});

describe("startConnectAction", () => {
  const fields = { client_id: sp.client_id, redirect_uri: sp.redirect_uri, code_challenge: challenge, scope: sp.scope, state: sp.state, resource: sp.resource };
  it("remembers the picked workspace and redirects to the connect start with the same request", async () => {
    await expect(startConnectAction(fields, "t1", "facebook", true)).rejects.toThrow("NEXT_REDIRECT");
    expect(h.remembered).toEqual(["t1"]);
    const { params } = viaStartRoute(h.redirected[0]);
    for (const k of KEYS) expect(params.get(k)).toBe(sp[k]);
    expect(h.redirected[0]).toContain("&ack=1");
  });
  it("does nothing for a bad request, a stranger, a viewer, a non-shop or another person's workspace", async () => {
    h.clientOk = false;
    expect(await startConnectAction(fields, "t1", "facebook", true)).toEqual({ ok: false });
    h.clientOk = true;
    h.userId = null;
    expect(await startConnectAction(fields, "t1", "facebook", true)).toEqual({ ok: false });
    h.userId = "u1"; h.role = "VIEWER";
    expect(await startConnectAction(fields, "t1", "facebook", true)).toEqual({ ok: false });
    h.role = "OWNER";
    expect(await startConnectAction(fields, "other", "facebook", true)).toEqual({ ok: false });
    expect(await startConnectAction({ ...fields, redirect_uri: "https://evil.example/cb" }, "t1", "facebook", true)).toEqual({ ok: false });
    expect(await startConnectAction(fields, "t1", "whatsapp", true)).toEqual({ ok: false });
    expect(h.redirected).toEqual([]);
    expect(h.remembered).toEqual([]);
  });
  it("chooseWorkspaceAction only accepts a shop this person can configure", async () => {
    expect(await chooseWorkspaceAction("t1")).toEqual({ ok: true });
    expect(h.remembered).toEqual(["t1"]);
    expect(await chooseWorkspaceAction("other")).toEqual({ ok: false });
    h.role = "VIEWER";
    expect(await chooseWorkspaceAction("t1")).toEqual({ ok: false });
  });
});

describe("what is already connected", () => {
  it("names the account per platform for each workspace, WhatsApp by its number", async () => {
    const c = await consentConnections(["t1", "t2"]);
    expect(c.t1).toEqual({ facebook: "Moon Shop", youtube: "Moon TV", whatsapp: "+964 750 000 0000" });
    expect(c.t2).toEqual({});
  });
});

describe("the step on the page", () => {
  const wa = { appId: "1", configId: "2", version: "v25.0" };
  function render(lang: Lang, tenantId = "t1", failed = false) {
    return renderToStaticMarkup(
      createElement(LangProvider, { lang, children: createElement(ConnectStep, {
        fields: sp, tenantId, activeId: "t1", wa, failed,
        connections: { t1: { facebook: "Moon Shop", whatsapp: "+964 750" }, t2: {} },
      }) }),
    );
  }
  it("the permission page links the whole privacy policy under its data notice", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const html = renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(ConsentForm, { fields: sp, clientName: "ChatGPT", host: "chatgpt.com", scopes: ["read"], workspaces: [{ id: "t1", name: "Moon Shop" }] }) }));
      expect(html).toMatch(new RegExp(`<a[^>]*href="/privacy"[^>]*>${mcpWords(lang).privacyLink}</a>`));
    }
  });
  for (const lang of ["ckb", "ar", "en"] as const) {
    it(`${lang}: five platforms, a tick and name where connected, and the connect-later line`, () => {
      const html = render(lang);
      const w = mcpWords(lang).consent;
      for (const n of ["Facebook", "Instagram", "TikTok", "YouTube", "WhatsApp"]) expect(html).toContain(n);
      expect(html).toContain(w.connectTitle);
      expect(html).toContain(w.connectHint);
      expect(html).toContain("Moon Shop");
      expect(html).toContain("+964 750");
      expect((html.match(/data-tick/g) ?? []).length).toBe(2);
      expect(html).not.toContain(w.connectFailed);
    });
  }
  it("shows no tick for a workspace with nothing connected, and the failure line after a refused connect", () => {
    expect(render("en", "t2")).not.toContain("data-tick");
    expect(render("en", "t1", true)).toContain(mcpWords("en").consent.connectFailed);
  });
  it("says why to connect now while nothing is connected, and Allow stays usable", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const w = mcpWords(lang).consent;
      const form = (connections: Record<string, Record<string, string>>) =>
        renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(ConsentForm, {
          fields: sp, clientName: "ChatGPT", host: "chatgpt.com", scopes: ["read"], workspaces: [{ id: "t1", name: "Moon Shop" }], connections,
        }) }));
      const empty = form({ t1: {} });
      expect(empty).toContain(w.connectWhy("ChatGPT"));
      expect(empty).not.toContain(w.connectHint);
      expect(empty).toContain(">Facebook<");
      expect(empty).toMatch(new RegExp(`<button type="button" class="gm-btn">${w.allow}</button>`));
      // A Telegram bot has no button here, but the workspace is not empty.
      const bot = renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(ConsentForm, {
        fields: sp, clientName: "ChatGPT", host: "chatgpt.com", scopes: ["read"], workspaces: [{ id: "t1", name: "Moon Shop" }], connections: { t1: {} }, telegram: { t1: true },
      }) }));
      expect(bot).toContain(w.connectHint);
      expect(bot).not.toContain(w.connectWhy("ChatGPT"));
      const some = form({ t1: { facebook: "Moon Shop" } });
      expect(some).toContain(w.connectHint);
      expect(some).not.toContain(w.connectWhy("ChatGPT"));
    }
  });
  it("has the same keys in all three languages", () => {
    const k = (l: Lang) => Object.keys(mcpWords(l).consent).sort().join();
    expect(k("ar")).toBe(k("ckb"));
    expect(k("en")).toBe(k("ckb"));
  });
});
