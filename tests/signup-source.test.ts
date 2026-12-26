import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ value: undefined as string | undefined, deleted: [] as string[] }));
const ip = vi.hoisted(() => ({ value: "91.0.0.1" }));
const db = vi.hoisted(() => ({
  user: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  tenant: { findFirst: vi.fn(), create: vi.fn() },
  membership: { upsert: vi.fn() },
}));
const nextAuth = vi.hoisted(() => ({ config: null as null | { events: { createUser: (a: { user: { id: string; name: string } }) => Promise<void> } } }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-real-ip": ip.value }),
  cookies: async () => ({ get: (n: string) => (n === "gm_src" && jar.value ? { value: jar.value } : undefined), delete: (n: string) => void jar.deleted.push(n) }),
}));
vi.mock("next-auth", () => ({ default: (config: never) => ((nextAuth.config = config), { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("@/lib/mailer", () => ({ emailEnabled: false }));
vi.mock("@/lib/email-code-store", () => ({ clearEmailCodes: vi.fn(), consumeEmailCode: vi.fn(), issueEmailCode: vi.fn() }));
vi.mock("@/lib/i18n", async () => { const { en } = await import("@/lib/i18n/en"); return { dict: () => en, getLang: async () => "en", inMcpFlowRequest: async () => false }; });

import "@/auth";
import { signupAction } from "@/app/signup/actions";
import { IRAQ_V4 } from "@/lib/i18n/iraq-ranges";
import { campaignQuery, parseSource, SOURCE_COOKIE, sourceOfVisit } from "@/lib/signup-source";
import { proxy } from "@/proxy";

const visit = (path: string, referer?: string) => {
  const u = new URL(`https://gituas.com${path}`);
  return sourceOfVisit({ path: u.pathname, params: u.searchParams, referer });
};

describe("what is remembered of a first visit", () => {
  it("keeps the campaign tags, the referring host and the page without its query", () => {
    expect(visit("/en/pricing?utm_source=facebook&utm_medium=cpc&utm_campaign=launch&fbclid=abc", "https://www.facebook.com/groups/1?u=2")).toEqual({
      source: "facebook", medium: "cpc", campaign: "launch", referrer: "facebook.com", landing: "/en/pricing",
    });
  });
  it("is nothing without a campaign or another website", () => {
    for (const referer of [undefined, "", "not a url", "https://gituas.com/en", "https://www.gituas.com/", "https://accounts.google.com/signin", "http://192.168.1.1/", "http://85.12.3.4:8080/x", "http://[2001:db8::1]/"]) expect(visit("/en", referer), String(referer)).toBeNull();
  });
  it("never keeps an e-mail address, a private token or a shop's buyer", () => {
    expect(visit("/en?utm_source=a%40b.com")).toBeNull();
    expect(visit("/join/secret-token", "https://mail.example.com/")).toEqual({ referrer: "mail.example.com", landing: "/join" });
    expect(visit("/w/some-shop", "https://www.instagram.com/")).toBeNull();
  });
  it("cleans a cookie again when it is read back", () => {
    expect(parseSource(JSON.stringify({ source: "x".repeat(500), referrer: "evil host/<b>", landing: "/join/tok", extra: 1 }))).toEqual({ source: "x".repeat(80), landing: "/join" });
    for (const bad of [undefined, "", "{", "null", "3", "[]", '{"source":5}']) expect(parseSource(bad), String(bad)).toBeNull();
  });
});

describe("the campaign that goes along to another browser", () => {
  it("carries only the campaign tags, and the new browser remembers them", () => {
    const first = JSON.stringify(sourceOfVisit({ path: "/ar/mcp", params: new URLSearchParams("utm_source=fb_ad&utm_campaign=mcp-ar&fbclid=x"), referer: "https://l.facebook.com/" }));
    const q = campaignQuery(first);
    expect(q).toBe("utm_source=fb_ad&utm_campaign=mcp-ar");
    expect(sourceOfVisit({ path: "/signup", params: new URLSearchParams(`next=%2Fapp&${q}`) })).toEqual({ source: "fb_ad", campaign: "mcp-ar", landing: "/signup" });
  });
  it("is empty without a campaign, and safe inside an Android link", () => {
    for (const none of [undefined, "", "{", JSON.stringify({ referrer: "google.com", landing: "/en" })]) expect(campaignQuery(none), String(none)).toBe("");
    expect(campaignQuery(JSON.stringify({ source: "a;end#b&next=/x" }))).toBe("utm_source=a%3Bend%23b%26next%3D%2Fx");
  });
});

describe("the cookie", () => {
  const open = (path: string, h: Record<string, string> = {}) =>
    proxy(new NextRequest(`https://gituas.com${path}`, { headers: { host: "gituas.com", accept: "text/html", "user-agent": "Mozilla/5.0 Chrome/126.0 Safari/537.36", ...h } })).cookies.get(SOURCE_COOKIE);

  it("is first-party, unreadable by scripts and gone after 30 days", () => {
    const c = open("/en?utm_source=tiktok");
    expect(parseSource(c?.value)).toEqual({ source: "tiktok", landing: "/en" });
    expect(c).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 86_400 });
  });
  it("is set on the first answer even when that sends the visitor on to another page", () => {
    expect(parseSource(open("/?utm_source=tiktok")?.value)).toEqual({ source: "tiktok", landing: "/" });
  });
  it.each([
    ["a second visit", { cookie: `${SOURCE_COOKIE}=%7B%7D` }],
    ["someone signed in", { cookie: "authjs.session-token=abc" }],
    ["a crawler", { "user-agent": "Googlebot/2.1" }],
    ["a script's request", { accept: "*/*" }],
    ["another address of ours", { host: "gituas.vercel.app" }],
  ])("is not set for %s", (_name, h) => expect(open("/en?utm_source=tiktok", h)).toBeUndefined());
});

describe("sign-up", () => {
  const SOURCE = { source: "facebook", referrer: "facebook.com", landing: "/en" };
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(jar, { value: JSON.stringify(SOURCE), deleted: [] });
    ip.value = "91.0.0.1";
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: "user-1234567890" });
    db.user.update.mockResolvedValue({ id: "user-1234567890" });
    db.tenant.findFirst.mockResolvedValue(null);
    db.tenant.create.mockResolvedValue({ id: "t1" });
  });
  const byEmail = () => signupAction({ name: "Ali", email: "ali@example.com", password: "long enough password" });
  const byGoogle = () => nextAuth.config!.events.createUser({ user: { id: "user-1234567890", name: "Ali" } });
  const region = () => db.tenant.create.mock.calls[0][0].data.region;

  it.each([["e-mail", byEmail], ["Google", byGoogle]])("by %s keeps the source, deletes the cookie and notes the region, never the address", async (_name, signup) => {
    await signup();
    expect(db.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "user-1234567890" }, data: { signupSource: SOURCE } }));
    expect(jar.deleted).toEqual([SOURCE_COOKIE]);
    expect(region()).toBe("outside");
    expect(JSON.stringify([db.user.create.mock.calls, db.user.update.mock.calls, db.tenant.create.mock.calls])).not.toContain("91.0.0.1");
  });
  it("knows an Iraqi address and one it cannot place", async () => {
    const n = IRAQ_V4[0][0] + 5;
    ip.value = [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");
    await byGoogle();
    expect(region()).toBe("iraq");
    db.tenant.create.mockClear();
    ip.value = "127.0.0.1";
    await byGoogle();
    expect(region()).toBe("unknown");
  });
  it("goes through when the source cannot be saved, or there is none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.user.update.mockRejectedValue(new Error("no such column"));
    expect((await byEmail()).ok).toBe(true);
    jar.value = undefined;
    db.user.update.mockClear();
    expect((await byEmail()).ok).toBe(true);
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
