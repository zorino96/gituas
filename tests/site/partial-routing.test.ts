import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import { noindexFor, rootLang } from "@/lib/hosts";
import { languageWithoutAsking } from "@/lib/i18n/gate";
import { sourceOfVisit } from "@/lib/signup-source";
import { PARTIAL_PAGES } from "@/lib/site/coverage";
import type { SitePath } from "@/lib/site/langs";
import { proxy } from "@/proxy";
import nextConfig from "../../next.config";

// How a visitor reaches the Spanish and Portuguese website. The pages are published by coverage.ts, so each test here
// publishes the two home pages itself and takes them back.
const home = [PARTIAL_PAGES.es, PARTIAL_PAGES.pt] as unknown as Set<SitePath>[];
const before = home.map((s) => s.has(""));
const publish = () => home.forEach((s) => s.add(""));
const unpublish = () => home.forEach((s) => s.delete(""));
afterEach(() => home.forEach((s, i) => (before[i] ? s.add("") : s.delete(""))));

describe("rootLang with Spanish and Portuguese", () => {
  const go = (acceptLanguage: string, o: { cookie?: string; site?: string; country?: string } = {}) => rootLang({ acceptLanguage, ...o });

  it("follows the browser's order when there is no cookie", () => {
    publish();
    expect(go("es-MX,es;q=0.9,en;q=0.8")).toBe("es");
    expect(go("es-419")).toBe("es");
    expect(go("pt-BR,pt;q=0.9")).toBe("pt");
    expect(go("de,pt-PT,en")).toBe("pt");
    expect(go("en-US,es;q=0.9")).toBe("en");
    expect(go("ar,es;q=0.9")).toBe("ar");
    expect(go("de-DE,tr")).toBe("en");
    expect(go("")).toBe("en");
  });

  it("keeps a saved choice; gm_site counts only beside an English or missing gm_lang", () => {
    publish();
    expect(go("es-MX", { cookie: "ar" })).toBe("ar");
    expect(go("es-MX", { cookie: "en" })).toBe("en");
    expect(go("en", { cookie: "en", site: "es" })).toBe("es");
    expect(go("en", { site: "pt" })).toBe("pt");
    expect(go("es", { cookie: "ckb", site: "es" })).toBe("ku");
    expect(go("en", { cookie: "en", site: "de" })).toBe("en");
  });

  it("leaves Iraq as it was", () => {
    publish();
    expect(go("es-MX", { country: "IQ" })).toBe("ku");
    expect(go("ar", { country: "iq" })).toBe("ar");
    expect(go("en", { cookie: "en", site: "es", country: "IQ" })).toBe("en");
  });

  it("never sends anyone to a home page that is not published", () => {
    unpublish();
    expect(go("es-MX")).toBe("en");
    expect(go("es-MX,ar;q=0.8")).toBe("ar");
    expect(go("pt-BR", { cookie: "en", site: "pt" })).toBe("en");
  });

  it("reaches '/' through the proxy, cookie and header both", () => {
    publish();
    const at = (headers: Record<string, string>) => proxy(new NextRequest("https://gituas.com/", { headers: { host: "gituas.com", accept: "text/html", ...headers } })).headers.get("location");
    expect(at({ "accept-language": "es-MX" })).toBe("https://gituas.com/es");
    expect(at({ "accept-language": "en", cookie: "gm_lang=en; gm_site=pt" })).toBe("https://gituas.com/pt");
  });
});

describe("the rest of the routing for /es and /pt", () => {
  it("marks copies on other hosts noindex", () => {
    for (const p of ["/es", "/pt/pricing"]) expect(noindexFor("gituas.vercel.app", p), p).toBe(true);
    expect(noindexFor("gituas.com", "/es")).toBe(false);
  });

  it("keeps the whole landing page for sign-up", () => {
    expect(sourceOfVisit({ path: "/pt/pricing", params: new URLSearchParams("utm_source=x") })).toEqual({ source: "x", landing: "/pt/pricing" });
  });

  it("opens the app in English for someone who came from a Spanish or Portuguese page", () => {
    for (const referer of ["https://gituas.com/es/pricing", "https://www.gituas.com/pt"]) {
      expect(languageWithoutAsking({ method: "GET", path: "/signup", userAgent: "Mozilla/5.0 Chrome/126.0", place: "iraq", referer })).toBe("en");
    }
  });

  it("says the language in a header and sends the legal addresses to the English originals, not for good", async () => {
    const headers = await nextConfig.headers!();
    for (const [l, tag] of [["es", "es-419"], ["pt", "pt-BR"]]) {
      expect(headers).toContainEqual({ source: `/${l}/:path*`, headers: [{ key: "Content-Language", value: tag }] });
    }
    const rules = await nextConfig.redirects!();
    for (const l of ["es", "pt"]) {
      for (const p of ["privacy", "terms", "data-deletion"]) expect(rules).toContainEqual({ source: `/${l}/${p}`, destination: `/${p}`, permanent: false });
    }
  });
});
