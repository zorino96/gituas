import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { ipPlace } from "@/lib/i18n/ip-place";
import { IRAQ_V4, IRAQ_V6 } from "@/lib/i18n/iraq-ranges";
import { proxy } from "@/proxy";

const dotted = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");
const IRAQ = dotted(IRAQ_V4[0][0] + 5);
const GERMANY = "91.0.0.1";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";
const open = (path: string, h: Record<string, string>) => proxy(new NextRequest(`https://gituas.com${path}`, { headers: { host: "gituas.com", accept: "text/html", "user-agent": CHROME, ...h } }));
const SIGNUP = "/signup?next=/app";

describe("where an address is", () => {
  it("knows Iraq, the rest of the world, and what it cannot place", () => {
    expect(ipPlace(IRAQ)).toBe("iraq");
    expect(ipPlace(`::ffff:${IRAQ}`)).toBe("iraq");
    expect(ipPlace("2a00:8ac0:1::5")).toBe("iraq");
    expect(ipPlace(GERMANY)).toBe("outside");
    expect(ipPlace("2001:4860:4860::8888")).toBe("outside");
    for (const x of ["", null, undefined, "unknown", "127.0.0.1", "10.1.2.3", "192.168.1.4", "100.64.0.9", "::1", "fd00::1", "999.1.1.1", "abc"]) expect(ipPlace(x), String(x)).toBe("unknown");
  });
  it("ends each range where it ends", () => {
    for (const [first, count] of IRAQ_V4) {
      expect(ipPlace(dotted(first))).toBe("iraq");
      expect(ipPlace(dotted(first + count - 1))).toBe("iraq");
      expect(ipPlace(dotted(first + count))).toBe("outside");
    }
  });
});

describe("IPv6 blocks", () => {
  it("places every Iraqi block, the small ones too, and not the one after a small one", () => {
    for (const b of IRAQ_V6) expect(ipPlace(b.split("/")[0]), b).toBe("iraq");
    const small = IRAQ_V6.find((b) => b.endsWith("/48"))!.split("/")[0].split("::")[0].split(":");
    expect(small).toHaveLength(3);
    expect(ipPlace(`${small[0]}:${small[1]}:${(parseInt(small[2], 16) ^ 0x8000).toString(16)}::1`)).toBe("outside");
  });
});

describe("a first visit from outside Iraq", () => {
  it.each(["de-DE,de;q=0.9", "fr-FR", "en-US,en;q=0.9", "pt-BR", ""])("opens in English without asking (%s), and remembers it", (al) => {
    const r = open(SIGNUP, { "x-real-ip": GERMANY, "accept-language": al });
    expect(r.headers.get("location")).toBeNull();
    expect(r.cookies.get("gm_lang")?.value).toBe("en");
    expect(r.headers.get("x-middleware-request-cookie")).toContain("gm_lang=en");
  });
  it("does the same for a link pressed inside the site, which never passes the chooser", () => {
    const r = open(SIGNUP, { "x-real-ip": GERMANY, "accept-language": "de-DE", accept: "*/*", rsc: "1", referer: "https://gituas.com/en" });
    expect(r.cookies.get("gm_lang")?.value).toBe("en");
  });
  it("keeps the sign-in cookie and the page asked for", () => {
    const r = open("/app/billing?x=1", { "x-real-ip": GERMANY, cookie: "authjs.session-token=abc" });
    expect(r.headers.get("x-middleware-request-cookie")).toContain("authjs.session-token=abc");
    expect(r.headers.get("x-middleware-request-x-gituas-next")).toBe("/app/billing?x=1");
  });
  it("keeps the language of the website page they came from", () => {
    expect(open(SIGNUP, { "x-real-ip": GERMANY, referer: "https://gituas.com/ku/pricing" }).cookies.get("gm_lang")?.value).toBe("ckb");
    expect(open(SIGNUP, { "x-real-ip": GERMANY, referer: "https://gituas.com/ar" }).cookies.get("gm_lang")?.value).toBe("ar");
    expect(open(SIGNUP, { "x-real-ip": GERMANY, referer: "https://evil.test/ku" }).cookies.get("gm_lang")?.value).toBe("en");
  });
  it.each([
    ["a Kurdish phone", { "x-real-ip": GERMANY, "accept-language": "ckb" }],
    ["an Arabic phone", { "x-real-ip": GERMANY, "accept-language": "ar-SY,en;q=0.5" }],
    ["a visitor in Iraq", { "x-real-ip": IRAQ, "accept-language": "en-US" }],
    ["an unknown address", { "accept-language": "en-US" }],
  ])("still asks %s", (_n, h) => {
    const r = open(SIGNUP, h);
    expect(r.headers.get("location")).toContain("/choose-language?next=");
    expect(r.cookies.get("gm_lang")).toBeUndefined();
  });
  it("never changes a saved choice, the AI-app pages or what crawlers read", () => {
    expect(open(SIGNUP, { "x-real-ip": GERMANY, cookie: "gm_lang=ckb" }).cookies.get("gm_lang")).toBeUndefined();
    expect(open("/signup?next=%2Fmcp-oauth%2Fauthorize", { "x-real-ip": GERMANY }).cookies.get("gm_lang")).toBeUndefined();
    expect(open(SIGNUP, { "x-real-ip": GERMANY, "user-agent": "facebookexternalhit/1.1" }).cookies.get("gm_lang")).toBeUndefined();
  });
});
