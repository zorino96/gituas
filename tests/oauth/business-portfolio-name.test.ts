import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Page list shows which business portfolio a Page came from (that is what business_management is used for). The name is kept
// with the pending choice only, and a business call that fails or times out never breaks a connect.

const db = vi.hoisted(() => ({
  oAuthState: { findUnique: vi.fn(), deleteMany: vi.fn() },
  oAuthPageChoice: { deleteMany: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
  oAuthCredential: { upsert: vi.fn(), count: vi.fn() },
  membership: { findUnique: vi.fn() },
  tenant: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const state = vi.hoisted(() => ({ lang: "en" }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn(async () => undefined) }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountRoom: vi.fn(async () => ({ ok: true })), AccountLimitError: class extends Error {} }));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "gm_lang" ? { name, value: state.lang } : undefined) }),
  headers: async () => new Headers(),
}));

import ChooseFacebookPage from "@/app/connect/facebook/page";
import { dict, type Lang } from "@/lib/i18n";
import { completeOAuth, fetchBusinessPages } from "@/lib/oauth/flow";

const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const page = (id: string, name: string) => ({ id, name, access_token: `tok-${id}` });

/** Facebook as the connect sees it: the Pages of /me/accounts, and the business calls. */
function facebook(accounts: unknown[], business: (url: string) => Response | Promise<Response>) {
  return vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/oauth/access_token")) return res({ access_token: "utok" });
    if (url.includes("/me/accounts")) return res({ data: accounts });
    if (url.includes("/me/businesses") || url.includes("_pages?")) return business(url);
    if (url.includes("/me/permissions")) return res({ data: ["pages_show_list", "read_insights", "business_management"].map((permission) => ({ permission, status: "granted" })) });
    if (url.includes("fields=id,name,picture")) return res({ id: "p1", name: "Shop" });
    return res({}, false);
  });
}

const portfolio = (name: unknown, owned: unknown[]) => (url: string) =>
  url.includes("/me/businesses") ? res({ data: [{ id: "b1", name }] }) : res({ data: url.includes("/b1/owned_pages") ? owned : [] });

const connect = () => completeOAuth("META_FACEBOOK", "code", "S", "u1");

beforeEach(() => {
  vi.clearAllMocks();
  state.lang = "en";
  for (const [k, v] of Object.entries({ FACEBOOK_APP_ID: "app1", FACEBOOK_APP_SECRET: "sec" })) vi.stubEnv(k, v);
  db.oAuthState.findUnique.mockResolvedValue({ provider: "META_FACEBOOK", tenantId: "t1", userId: "u1", codeVerifier: "v", redirectTo: "/app/settings", expiresAt: new Date(Date.now() + 60_000) });
  db.oAuthState.deleteMany.mockResolvedValue({ count: 1 });
  db.oAuthPageChoice.create.mockResolvedValue({ id: "c1" });
  db.tenant.findUnique.mockResolvedValue({ ownerId: "u1" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the portfolio name of a Page", () => {
  it("is kept for every Page found in a portfolio, also one that /me/accounts lists, with the permissions Facebook granted", async () => {
    vi.stubGlobal("fetch", facebook([page("p1", "Mine"), page("p3", "Solo")], portfolio("Bangasha", [page("p1", "Mine"), page("p2", "Theirs")])));
    expect((await connect()).redirectTo).toBe("/connect/facebook?c=c1");
    const data = db.oAuthPageChoice.create.mock.calls[0][0].data;
    expect(data.pages).toEqual([{ id: "p1", name: "Mine", business: "Bangasha" }, { id: "p3", name: "Solo" }, { id: "p2", name: "Theirs", business: "Bangasha" }]);
    expect(data.scopes).toEqual(["pages_show_list", "read_insights", "business_management"]);
  });

  it("is treated as somebody else's text: one line, no direction characters, capped", async () => {
    const flip = String.fromCodePoint(0x202e);
    const get = async (name: unknown) => (await fetchBusinessPages("u", facebook([], portfolio(name, [page("p2", "Theirs")])) as unknown as typeof fetch))[0];
    expect((await get(`  Bang${flip}asha\n\t ${"x".repeat(200)}`)).business).toBe(`Bang asha ${"x".repeat(50)}`);
    for (const none of [undefined, 7, "", `${flip}\n`]) expect(await get(none)).not.toHaveProperty("business");
  });
});

describe("a business call that does not work", () => {
  const broken: [string, () => Response | Promise<Response>][] = [
    ["is refused", () => res({ error: { message: "(#200) Requires business_management" } }, false)],
    ["times out", () => Promise.reject(new DOMException("slow", "TimeoutError"))],
    ["answers with no JSON", () => ({ ok: true, json: async () => Promise.reject(new Error("html")) }) as unknown as Response],
  ];

  it.each(broken)("%s: one Page still connects straight through", async (_, business) => {
    const fetcher = facebook([page("p1", "Shop")], business);
    vi.stubGlobal("fetch", fetcher);
    expect((await connect()).redirectTo).toBe("/app/settings");
    expect(db.oAuthPageChoice.create).not.toHaveBeenCalled();
    expect(db.oAuthCredential.upsert.mock.calls[0][0].create).toMatchObject({ providerAccountId: "p1", tokenEncrypted: "tok-p1" });
    // Every business call has its own time limit.
    for (const [url, init] of fetcher.mock.calls as unknown as [string, RequestInit | undefined][]) if (url.includes("/me/businesses")) expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("leaves the list of several Pages as it was", async () => {
    vi.stubGlobal("fetch", facebook([page("p1", "A"), page("p2", "B")], broken[1][1]));
    await connect();
    expect(db.oAuthPageChoice.create.mock.calls[0][0].data.pages).toEqual([{ id: "p1", name: "A" }, { id: "p2", name: "B" }]);
  });
});

describe("the Page list screen", () => {
  const show = async (pages: unknown) => {
    db.oAuthPageChoice.findUnique.mockResolvedValue({ tenantId: "t1", redirectTo: "/app/settings", pages, scopes: [], userTokenEncrypted: "utok", expiresAt: new Date(Date.now() + 60_000) });
    return renderToStaticMarkup(await ChooseFacebookPage({ searchParams: Promise.resolve({ c: "c1" }) }));
  };

  it("names the portfolio under its Page, in all three languages, as plain text", async () => {
    for (const lang of ["en", "ckb", "ar"] as Lang[]) {
      state.lang = lang;
      const label = dict(lang).connectFacebook.fromPortfolio;
      const html = await show([{ id: "p1", name: "Mine" }, { id: "p2", name: "Theirs", business: "<b>Bangasha</b>" }]);
      expect(html.split(label)).toHaveLength(2);
      expect(html).toContain(`${label} <bdi>&lt;b&gt;Bangasha&lt;/b&gt;</bdi>`);
    }
  });

  it("shows nothing new for Pages without one", async () => {
    const html = await show([{ id: "p1", name: "Mine" }, { id: "p2", name: "Other" }]);
    expect(html).not.toContain(dict("en").connectFacebook.fromPortfolio);
    expect(html).not.toContain("<bdi>");
  });
});
