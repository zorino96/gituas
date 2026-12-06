import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "@/proxy";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const HTML = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8";
const req = (url: string, o: { cookie?: string; ua?: string | null; accept?: string; method?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(url, {
    method: o.method ?? "GET",
    headers: {
      host: new URL(url).host,
      accept: o.accept ?? HTML,
      ...(o.ua === null ? {} : { "user-agent": o.ua ?? CHROME }),
      ...(o.cookie ? { cookie: o.cookie } : {}),
      ...(o.headers ?? {}),
    },
  });

describe("proxy: the language gate", () => {
  it("sends a first visit to the app to the chooser, remembering the page", () => {
    const r = proxy(req("https://gituas.com/app"));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("https://gituas.com/choose-language?next=%2Fapp");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("leaves the public front page open with no saved language (it has its own language links; reviewers open it)", () => {
    const r = proxy(req("https://gituas.com/"));
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("x-middleware-rewrite")).toContain("/welcome");
  });

  it("keeps the whole path and query of an app page", () => {
    const r = proxy(req("https://gituas.com/app/billing?invoice=abc"));
    expect(r.headers.get("location")).toBe("https://gituas.com/choose-language?next=%2Fapp%2Fbilling%3Finvoice%3Dabc");
  });

  it("gates the sign-in pages once they carry their product (a bare one is first sent to /app by the host rules)", () => {
    expect(proxy(req("https://gituas.com/login")).headers.get("location")).toBe("https://gituas.com/login?next=%2Fapp");
    expect(proxy(req("https://gituas.com/login?next=%2Fapp")).headers.get("location")).toBe("https://gituas.com/choose-language?next=%2Flogin%3Fnext%3D%252Fapp");
  });

  it("sets nothing itself: the cookie is written only by the person's own choice", () => {
    expect(proxy(req("https://gituas.com/app")).cookies.get("gm_lang")).toBeUndefined();
  });

  it.each(["ckb", "ar", "en"])("with the saved language %s, the front page opens as before (rewritten to the welcome page)", (lang) => {
    const r = proxy(req("https://gituas.com/", { cookie: `gm_lang=${lang}` }));
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("x-middleware-rewrite")).toContain("/welcome");
  });

  it("lets a crawler read the front page with no redirect", () => {
    for (const ua of ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "facebookexternalhit/1.1", null]) {
      const r = proxy(req("https://gituas.com/", { ua }));
      expect(r.headers.get("location"), String(ua)).toBeNull();
      expect(r.headers.get("x-middleware-rewrite")).toContain("/welcome");
    }
  });

  it.each(["/en", "/ku/pricing", "/ar/privacy", "/privacy", "/terms", "/data-deletion", "/robots.txt", "/sitemap.xml", "/llms.txt", "/mcp", "/mcp-oauth/authorize?x=1", "/mcp-link/connect?t=1", "/.well-known/oauth-protected-resource", "/api/cron/billing", "/m/a.jpg", "/w/shop"])(
    "never redirects %s",
    (path) => {
      const r = proxy(req(`https://gituas.com${path}`));
      expect(r.headers.get("location")).toBeNull();
    },
  );

  it("does not interrupt data requests, forms, scripts or the MCP sign-in", () => {
    expect(proxy(req("https://gituas.com/app", { accept: "*/*" })).headers.get("location")).toBeNull();
    expect(proxy(req("https://gituas.com/app", { method: "POST" })).headers.get("location")).toBeNull();
    expect(proxy(req("https://gituas.com/app", { headers: { rsc: "1" } })).headers.get("location")).toBeNull();
    expect(proxy(req("https://gituas.com/app", { headers: { "next-action": "abc" } })).headers.get("location")).toBeNull();
    expect(proxy(req("https://gituas.com/login?next=%2Fmcp-oauth%2Fauthorize%3Fa%3D1")).headers.get("location")).toBeNull();
  });

  it("leaves the newsroom domain and previews alone", () => {
    expect(proxy(req("https://hawalnoos.com/newsroom/news")).headers.get("location")).toBeNull();
    expect(proxy(req("https://hawalnoos.com/")).headers.get("location")).toBeNull();
    expect(proxy(req("https://gituas.vercel.app/app")).headers.get("location")).toBeNull();
  });

  it("never lets the hand-off from the newsroom be gated twice: ?ui_lang= still sets the cookie first", () => {
    const r = proxy(req("https://gituas.com/app?ui_lang=ar"));
    expect(r.headers.get("location")).toBe("https://gituas.com/app");
    expect(r.cookies.get("gm_lang")?.value).toBe("ar");
  });
});
