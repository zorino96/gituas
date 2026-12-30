import { beforeEach, describe, expect, it, vi } from "vitest";

// One click = sign in + allow. The sign-in step leaves a signed, single-use, ten-minute cookie that names exactly one authorize
// request; coming back signed in with one workspace finishes the grant through the same code path as the Allow button. With
// nothing connected yet the page shows the connect buttons first and no code is issued until a connect works or Allow is pressed.

const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  rows: [{ tenantId: "t1", role: "OWNER", tenant: { name: "Shop", kindChosen: true } }] as { tenantId: string; role: string; tenant: { name: string; kindChosen: boolean } }[],
  jar: new Map<string, string>(),
  setOpts: [] as { name: string; value: string; opts: Record<string, unknown> }[],
  deleted: [] as unknown[],
  issued: [] as Record<string, unknown>[],
  remembered: [] as string[],
  connected: false,
  telegram: false,
  redirected: [] as string[],
  gaps: [] as unknown[],
}));
vi.mock("@/lib/oauth/gaps", () => ({ connectGaps: async () => h.gaps }));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (h.jar.has(n) ? { name: n, value: h.jar.get(n) } : undefined),
    set: (n: string, v: string, opts: Record<string, unknown>) => { h.jar.set(n, v); h.setOpts.push({ name: n, value: v, opts }); },
    delete: (o: { name: string }) => { h.deleted.push(o); h.jar.delete(o.name); },
  }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { h.redirected.push(to); throw new Error("NEXT_REDIRECT"); } }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("@/app/app/app.css", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/app/lang-switch", () => ({ LangSwitch: () => null }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en", dirOf: () => "ltr" }));
vi.mock("@/lib/platform/tiktok-soon", () => ({ tiktokConnectSoon: async () => false }));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: async () => ({ META_FACEBOOK: h.connected ? [{ id: "p1", name: "Moon Shop" }] : [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
  rememberWorkspace: async (id: string) => { h.remembered.push(id); },
  currentWorkspace: async () => ({ id: "t1" }),
}));
vi.mock("@/lib/shop/ensure-shop", () => ({ ensureShop: async () => "x" }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpClient: { findUnique: async () => ({ name: "OpenCode", redirectUris: ["http://127.0.0.1:19876/cb", "myapp://cb"] }) },
    membership: {
      findMany: async () => h.rows,
      findFirst: async ({ where }: { where: { tenantId: string } }) => {
        const r = h.rows.find((x) => x.tenantId === where.tenantId);
        return r ? { role: r.role, tenant: { kind: "MERCHANT" } } : null;
      },
    },
    // findFirst: the Telegram bot; findMany: the WhatsApp numbers.
    store: { findMany: async () => [], findFirst: async () => (h.telegram ? { id: "s1" } : null) },
    mcpGrant: { findMany: async () => [] },
    mcpAuthCode: { create: async ({ data }: { data: Record<string, unknown> }) => { h.issued.push(data); return data; } },
  },
}));

import { isValidElement, type ReactNode } from "react";

import { autoConsentAction, beginConsentAction, decideAction, startConnectAction } from "@/app/mcp-oauth/authorize/actions";
import { AutoConsent } from "@/app/mcp-oauth/authorize/auto-consent";
import { ConsentForm } from "@/app/mcp-oauth/authorize/consent-form";
import AuthorizePage from "@/app/mcp-oauth/authorize/page";
import {
  consentRequestHash, consumePending, PENDING_COOKIE, PENDING_COOKIE_PATH, PENDING_TTL_SEC, pendingIsValid, readPending, resetSpentPending, signPending,
} from "@/lib/mcp/pending-consent";
import { pkceS256Challenge } from "@/lib/mcp/tokens";

const challenge = pkceS256Challenge("v".repeat(50));
const base: Record<string, string> = {
  client_id: "gc_x", redirect_uri: "http://127.0.0.1:19876/cb", code_challenge: challenge, scope: "read post", state: "st-1", resource: "https://gituas.com/mcp",
  response_type: "code", code_challenge_method: "S256",
};
const fields = { client_id: base.client_id, redirect_uri: base.redirect_uri, code_challenge: base.code_challenge, scope: base.scope, state: base.state, resource: base.resource };
const SECRET = "test-secret-123";

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  h.userId = "u1";
  h.rows = [{ tenantId: "t1", role: "OWNER", tenant: { name: "Shop", kindChosen: true } }];
  h.jar.clear(); h.setOpts.length = 0; h.deleted.length = 0; h.issued.length = 0; h.remembered.length = 0;
  h.connected = false; h.telegram = false; h.redirected.length = 0; h.gaps = [];
  process.env.TELEGRAM_ENABLED = "1"; delete process.env.TELEGRAM_TENANTS;
  resetSpentPending();
});

/** Which of the two the page chose, read from the element tree it returns (nothing is rendered, so no effect runs). */
function shows(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => shows(n, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return node.type === type || shows(node.props.children, type);
}
/** The props the page gave to one of its parts. */
function find(node: ReactNode, type: unknown): Record<string, unknown> | null {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  return node.type === type ? (node.props as Record<string, unknown>) : find(node.props.children, type);
}
const page = async (sp: Record<string, string> = base) => {
  const el = await AuthorizePage({ searchParams: Promise.resolve(sp) });
  return { auto: shows(el, AutoConsent), form: shows(el, ConsentForm) };
};

describe("the request hash", () => {
  it("is stable across key order, junk parameters, a trailing slash on resource and spacing in scope", () => {
    const h0 = consentRequestHash(base);
    expect(consentRequestHash({ junk: "x", ...Object.fromEntries(Object.entries(base).reverse()) })).toBe(h0);
    expect(consentRequestHash({ ...base, resource: "https://gituas.com/mcp/" })).toBe(h0);
    expect(consentRequestHash({ ...base, scope: "  read   post " })).toBe(h0);
  });
  it("changes when any one of client_id, redirect_uri, state, code_challenge, resource or scope changes", () => {
    const h0 = consentRequestHash(base);
    const variants: Record<string, string> = {
      client_id: "gc_y", redirect_uri: "myapp://cb", state: "st-2", code_challenge: pkceS256Challenge("w".repeat(50)), resource: "https://gituas.com", scope: "read",
    };
    for (const [k, v] of Object.entries(variants)) expect(consentRequestHash({ ...base, [k]: v }), k).not.toBe(h0);
  });
});

describe("the signed cookie value", () => {
  const hash = consentRequestHash(base);
  it("is valid for the exact request it was made for", () => {
    const v = signPending(hash);
    expect(pendingIsValid(v, hash)).toBe(true);
    expect(readPending(v, hash)).not.toBeNull();
  });
  it("is refused for a request that differs in any one parameter", () => {
    const v = signPending(hash);
    const diff: Record<string, string> = { client_id: "gc_y", redirect_uri: "myapp://cb", state: "other", code_challenge: pkceS256Challenge("w".repeat(50)), resource: "https://gituas.com" };
    for (const [k, val] of Object.entries(diff)) expect(pendingIsValid(v, consentRequestHash({ ...base, [k]: val })), k).toBe(false);
  });
  it("expires after ten minutes and refuses an expiry set further away", () => {
    const now = Date.now();
    const v = signPending(hash, now);
    expect(pendingIsValid(v, hash, now + (PENDING_TTL_SEC - 5) * 1000)).toBe(true);
    expect(pendingIsValid(v, hash, now + (PENDING_TTL_SEC + 1) * 1000)).toBe(false);
    const [ver, , nonce, mac] = v.split(".");
    expect(pendingIsValid(`${ver}.${Math.floor(now / 1000) + 99999}.${nonce}.${mac}`, hash, now)).toBe(false);
  });
  it("is single use", () => {
    const v = signPending(hash);
    expect(consumePending(v, hash)).toBe(true);
    expect(consumePending(v, hash)).toBe(false);
    expect(pendingIsValid(v, hash)).toBe(false);
  });
  it("refuses tampering, a wrong secret, a missing secret and garbage", () => {
    const v = signPending(hash);
    const parts = v.split(".");
    const flipped = parts[3].replace(/^./, (c) => (c === "0" ? "1" : "0"));
    expect(pendingIsValid([...parts.slice(0, 3), flipped].join("."), hash)).toBe(false);
    expect(pendingIsValid([parts[0], parts[1], "a".repeat(32), parts[3]].join("."), hash)).toBe(false);
    expect(pendingIsValid(v, hash, Date.now(), "another-secret")).toBe(false);
    expect(pendingIsValid(v, hash, Date.now(), "")).toBe(false);
    expect(() => signPending(hash, Date.now(), "")).toThrow();
    for (const g of [undefined, null, "", "v1.x.y.z", 42, v + "0"]) expect(pendingIsValid(g, hash)).toBe(false);
  });
});

describe("beginConsentAction (the button click)", () => {
  it("sets an httpOnly, SameSite=Lax, ten-minute cookie scoped to the consent page, and returns the sign-in path", async () => {
    const r = await beginConsentAction(fields, "google");
    expect(r.ok).toBe(true);
    expect(h.setOpts).toHaveLength(1);
    const c = h.setOpts[0];
    expect(c.name).toBe(PENDING_COOKIE);
    expect(c.opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: PENDING_COOKIE_PATH, maxAge: PENDING_TTL_SEC });
    expect(pendingIsValid(c.value, consentRequestHash(base))).toBe(true);
    if (r.ok) {
      const u = new URL(r.next, "https://gituas.com");
      expect(u.pathname).toBe("/mcp-oauth/authorize");
      for (const k of ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource"]) expect(u.searchParams.get(k)).toBe(base[k]);
    }
  });
  it("email goes to the shop sign-in with the authorize request as ?next", async () => {
    const r = await beginConsentAction(fields, "email");
    expect(r.ok).toBe(true);
    if (r.ok) {
      const u = new URL(r.next, "https://gituas.com");
      expect(u.pathname).toBe("/login");
      expect(u.searchParams.get("next")!.startsWith("/mcp-oauth/authorize?")).toBe(true);
    }
  });
  it("an unregistered redirect, plain PKCE or a wrong resource sets no cookie", async () => {
    for (const bad of [{ redirect_uri: "https://evil.example/cb" }, { code_challenge: "short" }, { resource: "https://other.example/mcp" }, { client_id: "" }]) {
      const r = await beginConsentAction({ ...fields, ...bad }, "google");
      expect(r.ok).toBe(false);
    }
    expect(h.setOpts).toHaveLength(0);
  });
  it("does nothing while MCP is off", async () => {
    process.env.MCP_ENABLED = "0";
    expect((await beginConsentAction(fields, "google")).ok).toBe(false);
    expect(h.setOpts).toHaveLength(0);
  });
});

describe("autoConsentAction (back from sign-in)", () => {
  async function click() {
    await beginConsentAction(fields, "google");
  }
  it("with the cookie and one workspace it issues the code, clears the cookie and returns the app's address", async () => {
    await click();
    const r = await autoConsentAction(fields);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe("http://127.0.0.1:19876/cb");
    expect(u.searchParams.get("state")).toBe("st-1");
    expect(u.searchParams.get("iss")).toBe("https://gituas.com");
    expect(u.searchParams.get("code")).toBeTruthy();
    expect(h.issued).toHaveLength(1);
    expect(h.jar.has(PENDING_COOKIE)).toBe(false);
    expect(h.deleted).toHaveLength(1);
  });
  it("issues exactly what the Allow button issues", async () => {
    const strip = (d: Record<string, unknown>) => ({ ...d, codeHash: "x", expiresAt: "x" });
    const viaButton = await decideAction(fields, "t1", true);
    const buttonRow = strip(h.issued[0]);
    h.issued.length = 0;
    await click();
    const auto = await autoConsentAction(fields);
    expect(viaButton.ok && auto.ok).toBe(true);
    expect(strip(h.issued[0])).toEqual(buttonRow);
    if (viaButton.ok && auto.ok) {
      const a = new URL(viaButton.url);
      const b = new URL(auto.url);
      expect(b.origin + b.pathname).toBe(a.origin + a.pathname);
      for (const k of ["state", "iss"]) expect(b.searchParams.get(k)).toBe(a.searchParams.get(k));
      expect([...b.searchParams.keys()].sort()).toEqual([...a.searchParams.keys()].sort());
    }
  });
  it("is single use: a second call, even with the same cookie value put back, issues nothing", async () => {
    await click();
    const value = h.jar.get(PENDING_COOKIE)!;
    expect((await autoConsentAction(fields)).ok).toBe(true);
    h.jar.set(PENDING_COOKIE, value);
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(1);
  });
  it("without a cookie nothing is issued", async () => {
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
  it("a cookie made for another request is ignored for any one changed parameter", async () => {
    await click();
    const value = h.jar.get(PENDING_COOKIE)!;
    for (const [k, v] of Object.entries({ state: "other", scope: "read", client_id: "gc_x2", redirect_uri: "myapp://cb", code_challenge: pkceS256Challenge("w".repeat(50)), resource: "https://gituas.com" })) {
      const r = await autoConsentAction({ ...fields, [k]: v });
      expect(r.ok, k).toBe(false);
    }
    expect(h.issued).toHaveLength(0);
    expect(h.jar.get(PENDING_COOKIE)).toBe(value);
  });
  it("an expired or tampered cookie is ignored", async () => {
    h.jar.set(PENDING_COOKIE, signPending(consentRequestHash(base), Date.now() - (PENDING_TTL_SEC + 5) * 1000));
    expect((await autoConsentAction(fields)).ok).toBe(false);
    await click();
    const cur = h.jar.get(PENDING_COOKIE)!;
    // Flip the signature's first character (changing the last base64 char can leave the decoded bytes the same).
    const parts = cur.split(".");
    parts[3] = parts[3].replace(/^./, (c) => (c === "0" ? "1" : "0"));
    h.jar.set(PENDING_COOKIE, parts.join("."));
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
  it("several workspaces fall back to the Allow page and use nothing up", async () => {
    h.rows = [
      { tenantId: "t1", role: "OWNER", tenant: { name: "A", kindChosen: true } },
      { tenantId: "t2", role: "OWNER", tenant: { name: "B", kindChosen: true } },
    ];
    await click();
    const value = h.jar.get(PENDING_COOKIE)!;
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
    expect(h.deleted).toHaveLength(0);
    expect(h.jar.get(PENDING_COOKIE)).toBe(value);
  });
  it("a signed-out visitor gets nothing", async () => {
    await click();
    h.userId = null;
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
  it("a role that cannot configure gives no workspace, so no code", async () => {
    h.rows = [{ tenantId: "t1", role: "VIEWER", tenant: { name: "A", kindChosen: true } }];
    await click();
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
});

describe("the page after the click: connect first when nothing is connected", () => {
  it("nothing connected: the Allow page with its connect buttons, and no code until Allow", async () => {
    await beginConsentAction(fields, "google");
    const value = h.jar.get(PENDING_COOKIE);
    expect(await page()).toEqual({ auto: false, form: true });
    expect(h.issued).toHaveLength(0);
    expect(h.jar.get(PENDING_COOKIE)).toBe(value);
    expect((await decideAction(fields, "t1", true)).ok).toBe(true);
    expect(h.issued).toHaveLength(1);
    expect(h.jar.has(PENDING_COOKIE)).toBe(false);
  });
  it("one account connected: finishes by itself, but only after the click", async () => {
    h.connected = true;
    expect(await page()).toEqual({ auto: false, form: true });
    await beginConsentAction(fields, "google");
    expect(await page()).toEqual({ auto: true, form: false });
    expect(await page({ ...base, error: "oauth_failed" })).toEqual({ auto: false, form: true });
    expect(h.issued).toHaveLength(0);
  });
  it("a Telegram bot is a connected account: one click with a valid cookie, and no line asking to connect", async () => {
    h.telegram = true;
    await beginConsentAction(fields, "google");
    expect(await page()).toEqual({ auto: true, form: false });
    const el = await AuthorizePage({ searchParams: Promise.resolve({ ...base, error: "oauth_failed" }) });
    expect(find(el, ConsentForm)?.telegram).toEqual({ t1: true });
    expect((await autoConsentAction(fields)).ok).toBe(true);
    expect(h.issued).toHaveLength(1);
  });
  it("a bot left over while Telegram is off counts for nothing", async () => {
    h.telegram = true;
    process.env.TELEGRAM_ENABLED = "0";
    await beginConsentAction(fields, "google");
    expect(await page()).toEqual({ auto: false, form: true });
  });
  it("a connect round trip comes back to the same request and then finishes once", async () => {
    await beginConsentAction(fields, "google");
    await expect(startConnectAction(fields, "t1", "facebook", true)).rejects.toThrow("NEXT_REDIRECT");
    const next = new URL(h.redirected[0], "https://gituas.com").searchParams.get("next")!;
    const back = Object.fromEntries(new URL(next, "https://gituas.com").searchParams);
    expect(consentRequestHash(back)).toBe(consentRequestHash(base));
    h.connected = true;
    expect(await page({ ...back, connected: "meta_facebook" })).toEqual({ auto: true, form: false });
    expect((await autoConsentAction(fields)).ok).toBe(true);
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(1);
  });
  it("Deny spends the click: a later connect or reload finishes nothing", async () => {
    await beginConsentAction(fields, "google");
    expect((await decideAction(fields, "t1", false)).ok).toBe(true);
    h.connected = true;
    expect(await page()).toEqual({ auto: false, form: true });
    expect((await autoConsentAction(fields)).ok).toBe(false);
    expect(h.issued).toHaveLength(0);
  });
});

describe("a connect that did not give everything (entry audit E7)", () => {
  it("shows the Allow page with what is missing instead of going back by itself", async () => {
    h.connected = true;
    h.jar.set(PENDING_COOKIE, signPending(consentRequestHash(base)));
    expect(await page()).toEqual({ auto: true, form: false });
    h.gaps = [{ provider: "META_FACEBOOK", accountId: "p1", name: "Moon Shop", missing: ["messages"], notSubscribed: false, movedAway: false, movedHere: false, otherAdAccounts: 0 }];
    expect(await page()).toEqual({ auto: false, form: true });
    expect(find(await AuthorizePage({ searchParams: Promise.resolve(base) }), ConsentForm)!.gaps).toEqual(h.gaps);
  });

  it("says beforehand that the first connect goes straight back", async () => {
    h.jar.set(PENDING_COOKIE, signPending(consentRequestHash(base)));
    expect(find(await AuthorizePage({ searchParams: Promise.resolve(base) }), ConsentForm)!.returnsByItself).toBe(true);
  });
});
