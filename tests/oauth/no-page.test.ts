import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ cookies: {} as Record<string, string>, user: { id: "u1" } as { id: string } | null }));
const db = vi.hoisted(() => ({ oAuthState: { findUnique: vi.fn() } }));
const completeOAuth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => (state.user ? { user: state.user } : null)) }));
vi.mock("@/lib/oauth/flow", () => ({ completeOAuth, NoAdAccountError: class extends Error {} }));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (state.cookies[name] ? { name, value: state.cookies[name] } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { GET } from "@/app/api/oauth/[provider]/callback/route";
import FacebookNoPage, { generateMetadata } from "@/app/connect/facebook/no-page/page";
import { dict, type Lang } from "@/lib/i18n";
import { AccountLimitError } from "@/lib/oauth/account-limit";
import { answerFor, guideFor, guideSlugs } from "@/lib/site/content";
import { LANG_TO_SITE, SITE_LANGS } from "@/lib/site/langs";

const SLUG = "connect-facebook-page-business-portfolio";
const NO_PAGE = new Error('Facebook: no page token returned — grant pages_show_list and ensure the user has a Page role. ({"data":[]})');

beforeEach(() => {
  state.cookies = {};
  state.user = { id: "u1" };
  completeOAuth.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

/** Where the callback sends the person when the connect throws `err`. */
async function landing(home: string, err: unknown = NO_PAGE, provider = "meta_facebook"): Promise<URL> {
  db.oAuthState.findUnique.mockResolvedValue({ redirectTo: home });
  completeOAuth.mockRejectedValue(err);
  const res = await GET(new Request(`https://gituas.com/api/oauth/${provider}/callback?code=C&state=S`), { params: Promise.resolve({ provider }) });
  return new URL(res.headers.get("location")!);
}

describe("the callback when Facebook sent no Page", () => {
  it("opens the help page and keeps where the connect started, with an AI app's whole query", async () => {
    for (const next of ["/app/settings", "/app/assistant", "/dashboard", "/mcp-link/connect?t=abc.DEF-1", "/mcp-oauth/authorize?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=x%26y"]) {
      for (const home of [next, `https://gituas.com${next}`]) {
        const to = await landing(home);
        expect(to.origin + to.pathname, home).toBe("https://gituas.com/connect/facebook/no-page");
        expect(to.searchParams.get("next"), home).toBe(next);
        expect([...to.searchParams.keys()], home).toEqual(["next"]);
      }
    }
  });

  it("never carries a hostile return address", async () => {
    for (const home of ["https://evil.example/x", "//evil.example", "/login", "/app/../../x", "https://evil.example//evil.example/app", "/mcp-link/connectX?t=1"]) {
      const to = await landing(home);
      expect(to.origin + to.pathname, home).toBe("https://gituas.com/connect/facebook/no-page");
      expect(to.searchParams.get("next"), home).toBe("/app/settings");
    }
  });

  it("leaves every other error code, and other platforms, as they were", async () => {
    const cases: [unknown, string][] = [
      [new AccountLimitError(2), "account_limit"],
      [new Error("Invalid state"), "state_expired"],
      [new Error("Facebook token exchange failed (400)"), "token_exchange_failed"],
      [new Error("Session mismatch"), "session_mismatch"],
      [new Error("Provider mismatch"), "provider_mismatch"],
      [new Error("boom"), "oauth_failed"],
    ];
    for (const [err, code] of cases) {
      const to = await landing("/app/assistant", err);
      expect(to.pathname + to.search, code).toBe(`/app/assistant?error=${code}`);
    }
    const ig = await landing("/app/settings", NO_PAGE, "meta_instagram");
    expect(ig.pathname + ig.search).toBe("/app/settings?error=no_pages");
  });
});

const page = async (next?: string | string[]) => renderToStaticMarkup(await FacebookNoPage({ searchParams: Promise.resolve({ next }) }));
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

describe("the no-Page help page", () => {
  it("renders in all three languages with the right links, and is not indexed", async () => {
    for (const lang of ["ckb", "ar", "en"] as Lang[]) {
      state.cookies = { gm_lang: lang };
      const html = await page("/app/assistant");
      const n = dict(lang).connectNoPage;
      expect(html).toContain(`dir="${lang === "en" ? "ltr" : "rtl"}"`);
      expect(html).toContain(n.title);
      expect(html.match(/<details/g)).toHaveLength(3);
      expect(html.match(/<li>/g)).toHaveLength(n.portfolio.steps.length);
      expect(hrefs(html)).toEqual([
        "https://www.facebook.com/pages/create",
        "mailto:hello@gituas.com",
        `/${LANG_TO_SITE[lang]}/guides/${SLUG}`,
        "/api/oauth/meta_facebook/start?more=1&next=%2Fapp%2Fassistant",
        "/api/oauth/meta_instagram/start?next=%2Fapp%2Fassistant",
        "/app/assistant",
      ]);
      const meta = await generateMetadata({ searchParams: Promise.resolve({}) });
      expect(meta).toEqual({ title: n.metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" });
    }
  });

  it("never claims an ownership confirmation the person did not give", async () => {
    expect(await page("/app/settings")).not.toContain("ack=");
  });

  it("refuses a hostile next", async () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/login", undefined]) {
      const html = await page(bad);
      expect(html).not.toMatch(/evil|javascript:/);
      expect(hrefs(html).at(-1)).toBe("/app/settings");
    }
  });

  it("is English inside an AI app's connect, whatever the saved shop language, and keeps that flow's query", async () => {
    state.cookies = { gm_lang: "ckb" };
    const next = "/mcp-oauth/authorize?client_id=c1&state=x";
    const html = await page(next);
    expect(html).toContain('lang="en"');
    expect(hrefs(html)).toContain(`/api/oauth/meta_facebook/start?more=1&next=${encodeURIComponent(next)}`);
    expect(hrefs(html).at(-1)).toBe(next);
  });

  it("sends a signed-out visitor to the sign-in and back", async () => {
    state.user = null;
    await expect(page("/app/assistant")).rejects.toThrow(`REDIRECT /login?next=${encodeURIComponent("/connect/facebook/no-page?next=%2Fapp%2Fassistant")}`);
  });
});

describe("the business portfolio guide", () => {
  it("is registered, linked from the connect answer, and puts removing the Page last with its cost", () => {
    expect(guideSlugs()).toContain(SLUG);
    for (const lang of SITE_LANGS) {
      const g = guideFor(lang, SLUG)!;
      expect(answerFor(lang, "connect-accounts", 0)!.related.guides).toContain(SLUG);
      expect(g.sections.at(-1)!.bullets).toHaveLength(3);
      expect(JSON.stringify(g)).toContain("hello@gituas.com");
      for (const label of ["Page access", "People with Facebook access", "Add New", "Accounts", "Pages"]) expect(JSON.stringify(g), `${lang} ${label}`).toContain(label);
    }
    expect(JSON.stringify(guideFor("en", SLUG)!.steps)).not.toMatch(/remove/i);
  });
});

describe("the way back from the help page (E4)", () => {
  it("never reads as a finished connect on the pages a connect link ends on", async () => {
    state.cookies = {};
    for (const next of ["/app/mcp-done", "/mcp-link/connect?t=abc"]) {
      const last = hrefs(await page(next)).at(-1)!;
      expect(new URL(last, "https://x").searchParams.get("error")).toBe("no_pages");
    }
  });
});
