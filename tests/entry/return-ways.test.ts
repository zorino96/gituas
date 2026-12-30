import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Entry audit E1, E4, E5, E11, E12, E13: the way back from a sign-in or a connect keeps what it was for and says what happened.

const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  cookie: "" as string,
  redirected: [] as string[],
  platform: "facebook" as string,
  expired: false,
  active: "t1",
  creds: [] as Record<string, unknown>[],
  inApp: false,
  plan: null as null | { gituasPlan: string; gituasPaidUntil: Date },
  consumed: 0,
  account: "" as string,
}));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null), ensureWorkspace: vi.fn(), googleEnabled: true }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "authjs.callback-url" && h.cookie ? { value: h.cookie } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { h.redirected.push(to); throw new Error("NEXT_REDIRECT"); } }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("@/app/app/app.css", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/app/lang-switch", () => ({ LangSwitch: () => null }));
vi.mock("@/app/login/login-card", () => ({ LoginCard: () => null }));
vi.mock("@/app/login/merchant-login", () => ({ MerchantLogin: () => null }));
vi.mock("@/app/login/in-app", () => ({ useInAppBrowser: () => h.inApp }));
vi.mock("@/app/mcp-oauth/authorize/actions", () => ({ beginConsentAction: vi.fn() }));
vi.mock("@/app/mcp-link/connect/connect-button", () => ({ ConnectButton: () => createElement("button", null, "go") }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en", dirOf: () => "ltr", inMcpFlowRequest: async () => false };
});
vi.mock("@/app/app/data", () => ({ rememberWorkspace: vi.fn(), currentWorkspace: async () => ({ id: h.active }) }));
vi.mock("@/lib/platform/tiktok-soon", () => ({ tiktokConnectSoon: async () => false }));
vi.mock("@/lib/mcp/links", () => ({
  peekLink: async () => (h.expired ? { ok: false, reason: "expired" } : { ok: true, link: { tenantId: "t1", payload: { platform: h.platform } } }),
  consumeLink: async () => (h.consumed++, { ok: true }),
}));
vi.mock("@/lib/mcp/consent-connections", () => ({ consentConnections: async () => ({ t1: h.account ? { facebook: h.account } : {} }) }));
vi.mock("@/lib/db", () => ({
  db: {
    membership: { findFirst: async () => ({ role: "OWNER", tenant: { kind: "MERCHANT" } }) },
    tenant: { findUnique: async () => ({ name: "Shop", ...h.plan }) },
    user: { findUnique: async () => null },
    oAuthCredential: { findMany: async () => h.creds },
    auditLog: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/email-code-store", () => ({
  issueEmailCode: async () => {
    const { en } = await import("@/lib/i18n/en");
    return { ok: false, field: "code", error: en.auth.code.justSent };
  },
  consumeEmailCode: vi.fn(),
  clearEmailCodes: vi.fn(),
}));
vi.mock("@/lib/mailer", () => ({ emailEnabled: true }));
vi.mock("@/lib/workspace/birth", () => ({ keepSignupSource: vi.fn() }));

import LoginPage from "@/app/login/page";
import { SignInStep } from "@/app/mcp-oauth/authorize/sign-in-step";
import { continueConnectAction } from "@/app/mcp-link/connect/actions";
import ConnectLinkPage from "@/app/mcp-link/connect/page";
import { signupAction } from "@/app/signup/actions";
import { mcpBlocked, mcpIncludedIn } from "@/lib/billing/mcp-included";
import { LangProvider } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";

beforeEach(() => {
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  Object.assign(h, { userId: "u1", cookie: "", redirected: [], platform: "facebook", inApp: false, plan: null, consumed: 0, account: "", expired: false, active: "t1", creds: [] });
});

describe("a failed Google sign-in keeps the whole request (E1)", () => {
  const go = async (sp: Record<string, string>) => {
    await LoginPage({ searchParams: Promise.resolve(sp) }).catch(() => undefined);
    return h.redirected.at(-1);
  };
  it("from the cookie and from callbackUrl, the query goes along", async () => {
    for (const next of ["/mcp-oauth/authorize?client_id=c1&code_challenge=x&state=s", "/mcp-link/connect?t=abc", "/app/billing/confirm?product=AI&plan=PRO&ws=t1"]) {
      h.cookie = `https://gituas.com${next}`;
      expect(await go({ error: "OAuthAccountNotLinked" })).toBe(next);
      h.cookie = "";
      expect(await go({ callbackUrl: `https://gituas.com${next}` })).toBe(next);
    }
  });
});

describe("the AI app's connect link (E5)", () => {
  const page = async (sp: Record<string, string>) => renderToStaticMarkup(await ConnectLinkPage({ searchParams: Promise.resolve({ t: "tok", ...sp }) }));
  it("is not used up by the press, and the platform comes back to it", async () => {
    await expect(continueConnectAction("tok")).rejects.toThrow("NEXT_REDIRECT");
    expect(h.redirected[0]).toBe(`/api/oauth/meta_facebook/start?next=${encodeURIComponent("/mcp-link/connect?t=tok")}`);
    expect(h.consumed).toBe(0);
  });
  it("says why a try failed and offers the button again", async () => {
    const html = await page({ error: "session_mismatch" });
    const { en } = await import("@/lib/i18n/en");
    expect(html).toContain(en.settings.connectErrors.session_mismatch);
    expect(html).toContain("<button");
  });
  it("shows the connected account and only then uses the link up", async () => {
    h.account = "Moon Shop";
    const html = await page({ connected: "meta_facebook" });
    expect(html).toContain("Moon Shop");
    expect(html).toContain(mcpWords("en").back.connected);
    expect(h.consumed).toBe(1);
  });
  it("still says it worked when the link ran out on the platform's page", async () => {
    h.expired = true;
    expect(await page({ connected: "meta_facebook" })).toContain(mcpWords("en").back.connected);
  });
  it("a note's reconnect button shows only while the link's workspace is the one worked in", async () => {
    h.platform = undefined as unknown as string;
    h.creds = [{ provider: "META_FACEBOOK", providerAccountId: "p1", providerAccountName: "Page", scopes: ["pages_show_list"] }];
    expect(await page({})).toContain("/api/oauth/meta_facebook/start");
    h.active = "t2";
    expect(await page({})).not.toContain("/api/oauth/meta_facebook/start");
  });
  it("the hub says that a connect worked, with a tick on the account", async () => {
    h.platform = undefined as unknown as string;
    h.account = "Moon Shop";
    expect(await page({ connected: "meta_facebook" })).toContain(mcpWords("en").back.connected);
  });
});

describe("sign-up after a reload (E12)", () => {
  it("goes on to the code box when a code was just sent", async () => {
    expect(await signupAction({ name: "Vera", email: "v@x.com", password: "my-password-1" })).toEqual({ ok: true, email: "v@x.com", verify: true });
  });
});

describe("the consent sign-in inside another app's browser (E13)", () => {
  const render = () =>
    renderToStaticMarkup(createElement(LangProvider, { lang: "en", children: createElement(SignInStep, {
      fields: {}, clientName: "ChatGPT", host: "chatgpt.com", scopes: ["read"], callbackUrl: "/mcp-oauth/authorize?client_id=c", signupHref: "/signup", googleEnabled: true,
    }) }));
  it("offers the real browser instead of Google", async () => {
    expect(render()).toContain(`class="gm-g"`);
    h.inApp = true;
    const { en } = await import("@/lib/i18n/en");
    const html = render();
    expect(html).not.toContain(`class="gm-g"`);
    expect(html).toContain(en.auth.common.copyLink);
  });
});

describe("MCP Unlimited inside PRO or MAX (E11)", () => {
  const day = 86_400_000;
  it("is named while the plan runs, and may be bought ahead only near its end", async () => {
    expect(await mcpIncludedIn("t1")).toBeNull();
    h.plan = { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + 20 * day) };
    expect(await mcpIncludedIn("t1")).toMatchObject({ plan: "PRO", endsSoon: false });
    // Told, but not stopped, until the platform owner decides.
    expect(mcpBlocked({ endsSoon: false })).toBe(false);
    vi.stubEnv("MCP_INCLUDED_BLOCK", "1");
    expect([mcpBlocked({ endsSoon: false }), mcpBlocked({ endsSoon: true }), mcpBlocked(null)]).toEqual([true, false, false]);
    vi.unstubAllEnvs();
    h.plan = { gituasPlan: "PRO", gituasPaidUntil: new Date(Date.now() + day) };
    expect(await mcpIncludedIn("t1")).toMatchObject({ endsSoon: true });
    h.plan = { gituasPlan: "BASIC", gituasPaidUntil: new Date(Date.now() + 20 * day) };
    expect(await mcpIncludedIn("t1")).toBeNull();
  });
});
