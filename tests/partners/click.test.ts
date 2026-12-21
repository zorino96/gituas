import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const partners: Record<string, { id: string; code: string; active: boolean }> = {};
const findUnique = vi.fn(async ({ where }: { where: { code: string } }) => partners[where.code] ?? null);
const upsert = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock("@/lib/db", () => ({ db: { partner: { findUnique: (a: never) => findUnique(a) }, partnerClick: { upsert: (a: unknown) => upsert(a) } } }));

import { GET, HEAD } from "@/app/r/[code]/route";
import { resetSeenClicks, seenClicks, SEEN_MAX } from "@/lib/partners/click-guard";
import { baghdadDay } from "@/lib/partners/cookies";

const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1";

function req(code: string, headers: Record<string, string> = {}, method = "GET") {
  const r = new NextRequest(`https://gituas.com/r/${code}`, { method, headers: { "user-agent": BROWSER, host: "gituas.com", ...headers } });
  return [r, { params: Promise.resolve({ code }) }] as const;
}

beforeEach(() => {
  resetSeenClicks();
  vi.stubEnv("PARTNERS_ENABLED", "1");
  for (const k of Object.keys(partners)) delete partners[k];
  partners.ahmad = { id: "p1", code: "ahmad", active: true };
  partners.old = { id: "p2", code: "old", active: false };
  partners.zana = { id: "p3", code: "zana", active: true };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("/r/<code>", () => {
  it("flag off: 404 and no database call", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    const res = await GET(...req("ahmad"));
    expect(res.status).toBe(404);
    expect(findUnique).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("unknown, inactive and malformed codes redirect home with no cookie and no count", async () => {
    for (const code of ["nobody", "old", "AB", "bad code", "-abc", "x".repeat(40)]) {
      const res = await GET(...req(encodeURIComponent(code)));
      expect(res.status, code).toBe(302);
      expect(res.headers.get("location"), code).toMatch(/^https:\/\/gituas\.com\/(en|ku|ar)$/);
      expect(res.headers.get("set-cookie"), code).toBeNull();
    }
    expect(upsert).not.toHaveBeenCalled();
  });

  it("known code: cookie (httpOnly, 60 days, lax, path), one count, redirect", async () => {
    const res = await GET(...req("ahmad", { "accept-language": "en-US" }));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://gituas.com/en");
    const c = res.headers.get("set-cookie") ?? "";
    expect(c).toMatch(/gituas_ref=ahmad/);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=lax/i);
    expect(c).toMatch(/Path=\//);
    expect(c).toMatch(/Max-Age=5184000/);
    expect(upsert).toHaveBeenCalledTimes(1);
    const arg = upsert.mock.calls[0][0] as { where: { partnerId_day: { partnerId: string; day: Date } }; create: { count: number } };
    expect(arg.where.partnerId_day.partnerId).toBe("p1");
    expect(arg.where.partnerId_day.day.toISOString().slice(0, 10)).toBe(baghdadDay(new Date()));
    expect(arg.create.count).toBe(1);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("redirects in the visitor's language", async () => {
    expect((await GET(...req("ahmad", { cookie: "gm_lang=ckb" }))).headers.get("location")).toBe("https://gituas.com/ku");
    expect((await GET(...req("ahmad", { cookie: "gm_lang=ar" }))).headers.get("location")).toBe("https://gituas.com/ar");
    expect((await GET(...req("ahmad", { cookie: "gm_lang=en" }))).headers.get("location")).toBe("https://gituas.com/en");
    expect((await GET(...req("ahmad", { "accept-language": "ar-IQ,ar;q=0.9" }))).headers.get("location")).toBe("https://gituas.com/ar");
    expect((await GET(...req("ahmad", { "cf-ipcountry": "DE" }))).headers.get("location")).toBe("https://gituas.com/en");
  });

  it("a second request the same day counts nothing more", async () => {
    const res = await GET(...req("ahmad", { cookie: `gituas_ref=ahmad; gituas_ref_d=${baghdadDay(new Date())}` }));
    expect(res.status).toBe(302);
    expect(upsert).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a marker from yesterday counts again", async () => {
    await GET(...req("ahmad", { cookie: "gituas_ref=ahmad; gituas_ref_d=2020-01-01" }));
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite a valid cookie of another partner", async () => {
    const res = await GET(...req("zana", { cookie: "gituas_ref=ahmad" }));
    expect(res.headers.get("set-cookie") ?? "").not.toMatch(/gituas_ref=zana/);
    expect(upsert).toHaveBeenCalledTimes(1); // the click on this link is honest, attribution stays with the first
  });

  it("replaces a cookie of an inactive or unknown partner", async () => {
    expect((await GET(...req("zana", { cookie: "gituas_ref=old" }))).headers.get("set-cookie") ?? "").toMatch(/gituas_ref=zana/);
    expect((await GET(...req("zana", { cookie: "gituas_ref=gone" }))).headers.get("set-cookie") ?? "").toMatch(/gituas_ref=zana/);
  });

  it("crawlers, previews and HEAD get the redirect only", async () => {
    for (const ua of ["Googlebot/2.1", "WhatsApp/2.23", "TelegramBot (like TwitterBot)", "facebookexternalhit/1.1", ""]) {
      const res = await GET(...req("ahmad", { "user-agent": ua }));
      expect(res.status, ua).toBe(302);
      expect(res.headers.get("set-cookie"), ua).toBeNull();
    }
    const head = await HEAD(...req("ahmad", {}, "HEAD"));
    expect(head.status).toBe(302);
    expect(head.headers.get("set-cookie")).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("a client that sends no cookie back counts once a day, not on every reload", async () => {
    for (let i = 0; i < 5; i++) expect((await GET(...req("ahmad", { "x-real-ip": "5.5.5.5" }))).status).toBe(302);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("another address, another browser or another partner's link counts separately", async () => {
    await GET(...req("ahmad", { "x-real-ip": "5.5.5.5" }));
    await GET(...req("ahmad", { "x-real-ip": "6.6.6.6" }));
    await GET(...req("ahmad", { "x-real-ip": "5.5.5.5", "user-agent": BROWSER.replace("iPhone", "Pixel") }));
    await GET(...req("zana", { "x-real-ip": "5.5.5.5" }));
    expect(upsert).toHaveBeenCalledTimes(4);
  });

  it("only a GET from a browser-like user agent counts and sets cookies", async () => {
    for (const ua of ["curl/8.4.0", "python-requests/2.31", "node-fetch/1.0", "Mozilla/5.0", "okhttp/4.9.0 Linux some-long-agent", "Mozilla/5.0 (compatible; Some Bot/1.0; +http://x.example) AppleWebKit/537.36", "x".repeat(600)]) {
      const res = await GET(...req("ahmad", { "user-agent": ua }));
      expect(res.status, ua).toBe(302);
      expect(res.headers.get("set-cookie"), ua).toBeNull();
    }
    expect(upsert).not.toHaveBeenCalled();
    expect(seenClicks()).toBe(0);
    expect((await GET(...req("ahmad", { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0" }))).headers.get("set-cookie")).toMatch(/gituas_ref=ahmad/);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("the in-memory set holds hashes only and stays capped", async () => {
    for (let i = 0; i < 25; i++) await GET(...req("ahmad", { "x-real-ip": `8.8.${i}.1` }));
    expect(seenClicks()).toBe(25);
    expect(SEEN_MAX).toBeLessThanOrEqual(100_000);
    const { firstClickToday } = await import("@/lib/partners/click-guard");
    resetSeenClicks();
    for (let i = 0; i < SEEN_MAX + 10; i++) firstClickToday(`ip${i}`, "ua", "2026-01-01", "ahmad");
    expect(seenClicks()).toBe(SEEN_MAX);
  });

  it("a count that failed to save lets the same client count on its next visit", async () => {
    upsert.mockRejectedValueOnce(new Error("db"));
    await GET(...req("ahmad", { "x-real-ip": "5.5.5.5" }));
    await GET(...req("ahmad", { "x-real-ip": "5.5.5.5" }));
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it("a failing count still redirects, and the day marker is not set", async () => {
    upsert.mockRejectedValueOnce(new Error("db"));
    const res = await GET(...req("ahmad"));
    expect(res.status).toBe(302);
    expect(res.headers.get("set-cookie") ?? "").not.toMatch(/gituas_ref_d/);
  });

  it("a failing lookup is treated as unknown: redirect home, never a 500", async () => {
    findUnique.mockRejectedValueOnce(new Error("db"));
    const res = await GET(...req("ahmad"));
    expect(res.status).toBe(302);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
