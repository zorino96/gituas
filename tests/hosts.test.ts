import { describe, expect, it } from "vitest";
import { isAppOrigin, publicUrl, routeFor, SHOP_ORIGIN } from "@/lib/hosts";

describe("routeFor on the retired newsroom domain", () => {
  const r = (path: string, search = "") => routeFor("hawalnoos.com", path, search);
  it("sends everything to the same address on the shop domain, permanently", () => {
    expect(r("/")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/`, permanent: true });
    expect(r("/en")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/en`, permanent: true });
    expect(r("/app/settings", "?a=1")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/app/settings?a=1`, permanent: true });
    expect(r("/api/auth/session")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/api/auth/session`, permanent: true });
    expect(r("/login", "?next=/app")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/login?next=/app`, permanent: true });
  });
  it("sends the old newsroom pages to the shop home", () => {
    expect(r("/newsroom/news", "?tab=new")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/`, permanent: true });
    expect(r("/newsroom")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/`, permanent: true });
    expect(r("/newsroom/card-render/abc", "?t=1")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/`, permanent: true });
  });
  it("does the same for the www copy", () => {
    expect(routeFor("www.hawalnoos.com", "/privacy", "?x=1")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/privacy?x=1`, permanent: true });
  });
});

describe("routeFor on the shop domain", () => {
  const r = (path: string, search = "") => routeFor("gituas.com", path, search);
  it("serves the public website's language pages as they are", () => {
    for (const p of ["/en", "/ku/pricing", "/ar/guides/kurdish-ai-video-ads"]) expect(r(p)).toEqual({ kind: "next" });
  });
  it("shows the welcome page at the root", () => {
    expect(r("/")).toEqual({ kind: "rewrite", path: "/welcome" });
  });
  it("opens sign-in, sign-up and forgot as the shop's when nothing says otherwise", () => {
    for (const p of ["/login", "/signup", "/forgot"]) {
      expect(r(p)).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}${p}?next=%2Fapp` });
    }
    expect(r("/login", "?next=%2Fdashboard")).toEqual({ kind: "next" });
    expect(r("/login", "?callbackUrl=%2Fdashboard")).toEqual({ kind: "next" });
    expect(r("/login", "?error=OAuthAccountNotLinked")).toEqual({ kind: "next" });
  });
  it("drops www", () => {
    expect(routeFor("www.gituas.com", "/app", "?x=1")).toEqual({ kind: "redirect", url: `${SHOP_ORIGIN}/app?x=1`, permanent: true });
  });
  it("leaves the shop and everything else alone", () => {
    for (const p of ["/app", "/app/publish", "/api/oauth/meta_facebook/callback", "/dashboard", "/privacy"]) {
      expect(r(p)).toEqual({ kind: "next" });
    }
  });
});

describe("routeFor elsewhere", () => {
  it("changes nothing on the vercel.app address, previews or localhost", () => {
    expect(routeFor("gituas.vercel.app", "/app/settings", "")).toEqual({ kind: "next" });
    expect(routeFor("localhost:3001", "/app", "")).toEqual({ kind: "next" });
  });
});

describe("isAppOrigin", () => {
  it("accepts our own origins only", () => {
    expect(isAppOrigin("https://hawalnoos.com")).toBe(false);
    expect(isAppOrigin("https://gituas.com")).toBe(true);
    expect(isAppOrigin("https://gituas.vercel.app")).toBe(true);
    expect(isAppOrigin("http://localhost:3001")).toBe(true);
    expect(isAppOrigin("https://evil.com")).toBe(false);
    expect(isAppOrigin("https://hawalnoos.com.evil.com")).toBe(false);
  });
});

describe("publicUrl (self-hosted behind Caddy)", () => {
  const req = (url: string, h: Record<string, string>) => ({ url, headers: new Headers(h) });
  it("swaps the local listen address for the domain the person used", () => {
    expect(publicUrl(req("http://localhost:3000/api/auth/callback/google?code=1", { host: "gituas.com" })).href)
      .toBe("https://gituas.com/api/auth/callback/google?code=1");
  });
  it("never trusts a Host that is not ours", () => {
    expect(publicUrl(req("http://localhost:3000/x", { host: "evil.com" })).origin).toBe("http://localhost:3000");
    expect(publicUrl(req("https://gituas.vercel.app/x", { host: "gituas.vercel.app" })).origin).toBe("https://gituas.vercel.app");
  });
  it("leaves an already-correct URL alone", () => {
    expect(publicUrl(req("https://gituas.com/a?b=1", { host: "gituas.com" })).href).toBe("https://gituas.com/a?b=1");
  });
});
