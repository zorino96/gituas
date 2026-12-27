import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { isCrawler } from "@/lib/i18n/bots";
import { afterChoice, chooserUrl, isGateHost, languageWithoutAsking, needsLanguageChoice, resolveChoice } from "@/lib/i18n/gate";
import { ERROR_WORDS } from "@/lib/i18n/error-words";
import { LEGAL_CHROME } from "@/lib/i18n/legal-chrome";
import { CHECKOUT_WORDS } from "@/lib/billing/checkout-words";
import { proxy } from "@/proxy";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const ask = (path: string, over: Partial<Parameters<typeof needsLanguageChoice>[0]> = {}) => {
  const [p, q] = path.split("?");
  return needsLanguageChoice({ method: "GET", accept: HTML, path: p, search: q ? `?${q}` : "", cookie: undefined, userAgent: CHROME, ...over });
};

describe("language gate: who is sent to choose", () => {
  it.each(["/login", "/signup", "/forgot", "/app", "/app/", "/app/billing", "/app/settings", "/offline", "/login?next=/app", "/signup?next=%2Fapp"])("a first visit to %s must choose", (path) => {
    expect(ask(path)).toBe(true);
  });

  it("a saved language of ours lets everything through; an unknown value does not count", () => {
    for (const c of ["ckb", "ar", "en"]) expect(ask("/app", { cookie: c })).toBe(false);
    expect(ask("/app", { cookie: "xx" })).toBe(true);
    expect(ask("/app", { cookie: "" })).toBe(true);
  });

  it.each([
    "/en", "/ku", "/ar", "/en/pricing", "/ku/privacy", "/ar/terms",
    "/privacy", "/terms", "/data-deletion",
    "/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/manifest.webmanifest", "/icon.png", "/apple-icon.png", "/opengraph-image.png",
    "/api/cron/billing", "/api/billing/wayl", "/_next/static/x.js", "/m/abc.jpg", "/w/my-shop",
    "/mcp", "/mcp-oauth/authorize", "/mcp-link/connect", "/.well-known/oauth-authorization-server", "/app/mcp-done",
    "/", "/connect/facebook", "/choose-language", "/newsroom/news", "/studio-render/x", "/appendix", "/applications",
  ])("never gates %s", (path) => {
    expect(ask(path)).toBe(false);
  });

  it("lets the sign-in pages of an AI app's connect flow through (that flow has its own default language)", () => {
    expect(ask("/login?next=/mcp-oauth/authorize?client_id=x")).toBe(false);
    expect(ask("/signup?next=%2Fmcp-link%2Fconnect%3Ft%3Dabc")).toBe(false);
    expect(ask("/forgot?callbackUrl=https%3A%2F%2Fgituas.com%2Fmcp-oauth%2Fauthorize")).toBe(false);
    expect(ask("/login?next=/app/mcp-oauth-lookalike")).toBe(true);
  });

  it("only asks for page navigations: GET/HEAD that accept HTML", () => {
    expect(ask("/app", { method: "HEAD" })).toBe(true);
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) expect(ask("/app", { method })).toBe(false);
    expect(ask("/app", { accept: "*/*" })).toBe(false);
    expect(ask("/app", { accept: "application/json" })).toBe(false);
    expect(ask("/app", { accept: "text/x-component" })).toBe(false);
    expect(ask("/app", { accept: null })).toBe(false);
    expect(ask("/app", { internalFetch: true })).toBe(false);
  });

  it("lets crawlers, link previews, AI agents and requests without a user agent read the page as it is", () => {
    for (const ua of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
      "WhatsApp/2.23.20 A",
      "Twitterbot/1.0",
      "TikTokSpider",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
      "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
      "Mozilla/5.0 (Linux; Android 11; moto g power) AppleWebKit/537.36 Chrome/109 Mobile Safari/537.36 Chrome-Lighthouse",
      "Slackbot-LinkExpanding 1.0",
    ]) {
      expect(isCrawler(ua), ua).toBe(true);
      expect(ask("/app", { userAgent: ua }), ua).toBe(false);
    }
    expect(ask("/app", { userAgent: "" })).toBe(false);
    expect(ask("/app", { userAgent: null })).toBe(false);
    expect(isCrawler("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/126.0 Safari/537.36")).toBe(true);
  });

  it("does not take people for crawlers", () => {
    for (const ua of [CHROME, "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0"]) {
      expect(isCrawler(ua)).toBe(false);
    }
  });

  it("belongs to the shop's own domain and a local run only", () => {
    for (const h of ["gituas.com", "www.gituas.com", "GITUAS.com:443", "localhost:3000", "127.0.0.1:3000"]) expect(isGateHost(h), h).toBe(true);
    for (const h of ["hawalnoos.com", "www.hawalnoos.com", "gituas.vercel.app", "evil-gituas.com", ""]) expect(isGateHost(h), h).toBe(false);
  });
});

describe("language gate: a language that goes along", () => {
  type In = Parameters<typeof languageWithoutAsking>[0];
  const give = (path: string, over: Partial<In> = {}) => {
    const q = path.indexOf("?");
    const [p, search] = q < 0 ? [path, ""] : [path.slice(0, q), path.slice(q)];
    return languageWithoutAsking({ method: "GET", accept: HTML, path: p, search, userAgent: CHROME, place: "iraq", acceptLanguage: "en-US", ...over });
  };

  it.each(["iraq", "outside", "unknown"] as const)("takes the address's own lang without asking (%s)", (place) => {
    for (const lang of ["ckb", "ar", "en"]) expect(give(`/signup?next=%2Fapp&lang=${lang}`, { place, acceptLanguage: "ar" })).toBe(lang);
  });

  it.each(["iraq", "outside", "unknown"] as const)("keeps the language of the Kurdish or Arabic website page (%s)", (place) => {
    expect(give("/signup", { place, referer: "https://gituas.com/ku/mcp" })).toBe("ckb");
    expect(give("/signup", { place, referer: "https://www.gituas.com/ar" })).toBe("ar");
  });

  it("puts the address before the website page", () => {
    expect(give("/signup?lang=en", { referer: "https://gituas.com/ar/mcp" })).toBe("en");
  });

  it("still asks in Iraq and at an unknown address when nothing says the language", () => {
    for (const place of ["iraq", "unknown"] as const) {
      expect(give("/signup", { place })).toBeNull();
      expect(give("/signup", { place, referer: "https://gituas.com/en/mcp" })).toBeNull();
      expect(give("/signup", { place, referer: "https://evil.test/ku" })).toBeNull();
    }
    expect(give("/signup", { place: "outside" })).toBe("en");
  });

  it("ignores a lang that is not ours, and one inside next", () => {
    for (const path of ["/signup?lang=ku", "/signup?lang=AR", "/signup?lang=", "/signup?ui=1&next=%2Fapp%3Flang%3Dar", "/signup?next=/app%3Flang=ar"]) expect(give(path), path).toBeNull();
    expect(give("/signup?lang=xx", { referer: "https://gituas.com/ar" })).toBe("ar");
  });

  it("never wins over a saved language, and only counts on a person's own entrance", () => {
    expect(give("/signup?lang=ar", { cookie: "ckb" })).toBeNull();
    expect(give("/signup?lang=ar", { userAgent: "facebookexternalhit/1.1" })).toBeNull();
    expect(give("/signup?lang=ar", { method: "POST" })).toBeNull();
    for (const path of ["/en/mcp?lang=ar", "/?lang=ar", "/api/x?lang=ar", "/icon.png?lang=ar", "/mcp-oauth/authorize?lang=ar", "/signup?next=%2Fmcp-oauth%2Fauthorize&lang=ar"]) {
      expect(give(path, { referer: "https://gituas.com/ar" }), path).toBeNull();
    }
  });
});

describe("language gate: the other browser after an app's built-in one", () => {
  it("is served the page in the carried language and remembers it, without the chooser", () => {
    const r = proxy(new NextRequest("https://gituas.com/signup?next=%2Fapp&lang=ar", { headers: { host: "gituas.com", accept: HTML, "user-agent": CHROME } }));
    expect(r.headers.get("location")).toBeNull();
    expect(r.cookies.get("gm_lang")?.value).toBe("ar");
    expect(r.headers.get("x-middleware-request-cookie")).toContain("gm_lang=ar");
  });
});

describe("language gate: the chooser", () => {
  it("carries the requested page in next", () => {
    expect(chooserUrl("/app/billing", "?invoice=1")).toBe("/choose-language?next=%2Fapp%2Fbilling%3Finvoice%3D1");
    expect(chooserUrl("/", "")).toBe("/choose-language?next=%2F");
  });

  it("goes on to a path on this site, never somewhere else, never back to the chooser", () => {
    expect(afterChoice("/app/billing?invoice=1")).toBe("/app/billing?invoice=1");
    expect(afterChoice("/")).toBe("/");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com", "javascript:alert(1)", "evil.com", "", undefined, null, 5, "/a/%2e%2e//evil.com", "/choose-language", "/choose-language?next=/app"]) {
      expect(afterChoice(bad), String(bad)).toBe("/");
    }
  });

  it("accepts only our three languages", () => {
    expect(resolveChoice("ar", "/app")).toEqual({ lang: "ar", target: "/app" });
    expect(resolveChoice("en", undefined)).toEqual({ lang: "en", target: "/" });
    expect(resolveChoice("ckb", "https://evil.com")).toEqual({ lang: "ckb", target: "/" });
    for (const bad of ["ku", "EN", "", null, undefined, 1, "ckb;x"]) expect(resolveChoice(bad, "/app").lang).toBeNull();
  });
});

describe("words in all three languages", () => {
  const same = (a: object, b: object) => expect(Object.keys(a)).toEqual(Object.keys(b));
  it("keep key parity and are never empty", () => {
    for (const table of [ERROR_WORDS, LEGAL_CHROME, CHECKOUT_WORDS] as Record<string, Record<string, string>>[]) {
      same(table.ckb, table.ar);
      same(table.ckb, table.en);
      for (const lang of Object.keys(table)) for (const v of Object.values(table[lang])) expect(v.trim().length).toBeGreaterThan(0);
    }
  });
});
