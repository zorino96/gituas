import type React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// PA9: with PARTNERS_ENABLED unset the whole partners feature is invisible and inert. One sweep over every entry point:
// the /r link, the /partner pages and actions, the owner's page and Settings link, and the sign-up paths (no cookie is read).

const { cookiesFn, cookieGet, dbCall, spy } = vi.hoisted(() => {
  const dbCall = vi.fn();
  return {
    cookiesFn: vi.fn(),
    cookieGet: vi.fn(),
    dbCall,
    spy: (name: string) => async (...a: unknown[]) => {
      dbCall(name, a);
      return null;
    },
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => {
    cookiesFn();
    return { get: cookieGet, set: vi.fn(), delete: vi.fn() };
  },
  headers: async () => new Headers({ "accept-language": "en" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  },
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("@/app/partner/partner.css", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/app/app.css", () => ({}));
vi.mock("@/lib/mailer", () => ({ emailEnabled: true, sendEmail: vi.fn() }));

// The platform owner is signed in, so only the flag can be what hides things.
vi.mock("next-auth", () => ({ default: () => ({ handlers: {}, auth: {}, signIn: {}, signOut: {} }) }));
vi.mock("next-auth/providers/github", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/google", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/credentials", () => ({ default: () => ({}) }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("@/lib/password", () => ({ normalizeEmail: (s: string) => s.trim().toLowerCase(), verifyPassword: async () => false }));
vi.mock("@/auth", async (orig) => ({ ...(await orig<typeof import("@/auth")>()), auth: async () => ({ user: { id: "owner" } }) }));

vi.mock("@/lib/db", () => ({
  db: {
    partner: { findUnique: spy("partner.findUnique"), findMany: spy("partner.findMany"), findFirst: spy("partner.findFirst"), create: spy("partner.create"), updateMany: spy("partner.updateMany") },
    partnerClick: { upsert: spy("partnerClick.upsert"), findMany: spy("partnerClick.findMany") },
    user: { findUnique: spy("user.findUnique") },
    tenant: { findMany: async () => [], findFirst: spy("tenant.findFirst"), create: async () => ({ id: "t-new" }), update: spy("tenant.update"), updateMany: spy("tenant.updateMany") },
    membership: { upsert: spy("membership.upsert") },
    invoice: { findMany: spy("invoice.findMany") },
    emailCode: { findFirst: spy("emailCode.findFirst"), count: spy("emailCode.count"), create: spy("emailCode.create") },
    $transaction: async (fn: (t: unknown) => Promise<string>) =>
      fn({
        $executeRaw: async () => 0,
        tenant: { findMany: async () => [], update: spy("tx.tenant.update"), create: async () => ({ id: "t-new" }) },
        auditLog: { create: async () => ({}) },
      }),
  },
}));
vi.mock("@/lib/workspace/birth", () => ({ regionOfRequest: async () => "unknown", keepSignupSource: async () => undefined }));

import { ensureWorkspace } from "@/auth";
import OwnerPartnersPage from "@/app/app/partners/page";
import { createPartnerAction, recordPayoutAction, setPartnerActiveAction } from "@/app/app/partners/actions";
import { SettingsClient } from "@/app/app/settings/settings-client";
import PartnerLayout from "@/app/partner/layout";
import PartnerPage from "@/app/partner/page";
import { partnerLogoutAction, requestPartnerCodeAction, verifyPartnerCodeAction } from "@/app/partner/actions";
import { GET, HEAD } from "@/app/r/[code]/route";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { attributeNewWorkspace } from "@/lib/partners/attribute";
import { isPlatformOwnerUser } from "@/lib/partners/owner";
import { ensureShop } from "@/lib/shop/ensure-shop";

const is404 = { digest: expect.stringContaining("404") };
const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1";
const link = (method = "GET") => [new NextRequest("https://gituas.com/r/ahmad", { method, headers: { "user-agent": BROWSER, host: "gituas.com" } }), { params: Promise.resolve({ code: "ahmad" }) }] as const;

beforeEach(() => {
  vi.stubEnv("PARTNERS_ENABLED", ""); // unset behaves the same as "": the flag is on only for "1"
  vi.stubEnv("PLATFORM_OWNER_EMAIL", "boss@example.com");
  cookieGet.mockReturnValue({ value: "ahmad" }); // a partner cookie is present: only the flag can make it be ignored
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("PARTNERS_ENABLED unset", () => {
  it("/r/<code> is a 404 for GET and HEAD, with no cookie, no count and no database call", async () => {
    for (const res of [await GET(...link()), await HEAD(...link("HEAD"))]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(dbCall).not.toHaveBeenCalled();
    expect(cookiesFn).not.toHaveBeenCalled();
  });

  it("/partner (page and layout) is a 404", async () => {
    await expect(PartnerPage()).rejects.toMatchObject(is404);
    await expect(PartnerLayout({ children: null })).rejects.toMatchObject(is404);
    expect(dbCall).not.toHaveBeenCalled();
  });

  it("the partner sign-in and logout actions refuse and touch nothing", async () => {
    expect((await requestPartnerCodeAction({ email: "ahmad@x.com" })).ok).toBe(false);
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code: "123456" })).ok).toBe(false);
    await partnerLogoutAction();
    expect(dbCall).not.toHaveBeenCalled();
  });

  it("the owner's page is a 404 and its actions refuse, even for the platform owner", async () => {
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
    expect((await createPartnerAction({ name: "A", email: "a@b.com", code: "abc" })).ok).toBe(false);
    expect((await setPartnerActiveAction("p0", false)).ok).toBe(false);
    expect((await recordPayoutAction({ partnerId: "p0", amountIqd: 1000, paidOn: "2026-12-01", note: "" })).ok).toBe(false);
    expect(dbCall).not.toHaveBeenCalled();
  });

  it("the owner link is hidden: no owner check queries anything, and Settings shows no Partners link", async () => {
    expect(await isPlatformOwnerUser("owner")).toBe(false);
    expect(dbCall).not.toHaveBeenCalled();
    const html = renderToStaticMarkup(
      createElement(
        LangProvider as unknown as (p: { lang: Lang }) => React.ReactElement,
        { lang: "en" },
        createElement(SettingsClient as never, { slug: "s", whatsappNumber: null, waNumber: null, connections: [], account: { email: null, hasPassword: false }, partners: false }),
      ),
    );
    expect(html).not.toContain("/app/partners");
  });

  it("attribution, ensureShop and ensureWorkspace never read a cookie or touch a partner table", async () => {
    await attributeNewWorkspace("t1", "u1");
    expect(await ensureShop("user-12345678")).toBe("t-new");
    expect(await ensureWorkspace("user-12345678", "Shop")).toEqual({ id: "t-new" });
    expect(cookiesFn).not.toHaveBeenCalled();
    const partnerCalls = dbCall.mock.calls.filter(([name]) => /^(partner|partnerClick)\./.test(String(name)) || name === "tenant.updateMany");
    expect(partnerCalls).toEqual([]);
  });
});
