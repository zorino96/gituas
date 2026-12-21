import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined) }), headers: async () => new Headers() }));
const find = vi.fn();
vi.mock("@/lib/db", () => ({ db: { partner: { findUnique: (a: unknown) => find(a) } } }));

import { currentPartner, PARTNER_COOKIE, PARTNER_SESSION_SEC, partnerCookieOptions, readPartnerSession, signPartnerSession } from "@/lib/partners/session";

const SECRET = "test-secret-1";
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

beforeEach(() => {
  jar.clear();
  vi.stubEnv("AUTH_SECRET", SECRET);
  vi.stubEnv("PARTNERS_ENABLED", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  find.mockReset();
});

describe("partner session cookie value", () => {
  it("round trips", () => {
    const v = signPartnerSession("clx123abc", NOW);
    expect(v).toMatch(/^v1\.clx123abc\.\d+\.[0-9a-f]{64}$/);
    expect(readPartnerSession(v, NOW + 1000)).toBe("clx123abc");
  });

  it("lasts 30 days, not 31", () => {
    const v = signPartnerSession("clx123abc", NOW);
    expect(readPartnerSession(v, NOW + (PARTNER_SESSION_SEC - 5) * 1000)).toBe("clx123abc");
    expect(readPartnerSession(v, NOW + (PARTNER_SESSION_SEC + 5) * 1000)).toBeNull();
  });

  it("refuses a tampered id, a tampered expiry, another secret and malformed values", () => {
    const [v1, id, exp, mac] = signPartnerSession("clx123abc", NOW).split(".");
    expect(readPartnerSession([v1, "clx999zzz", exp, mac].join("."), NOW)).toBeNull();
    expect(readPartnerSession([v1, id, String(Number(exp) + 86400 * 365), mac].join("."), NOW)).toBeNull();
    expect(readPartnerSession([v1, id, String(Number(exp) + 1), mac].join("."), NOW)).toBeNull();
    expect(readPartnerSession(signPartnerSession("clx123abc", NOW), NOW, "other-secret")).toBeNull();
    for (const bad of ["", "v1", "v1.a.b.c", `v2.${id}.${exp}.${mac}`, `v1.${id}.${exp}.${mac.slice(2)}`, null, undefined, 42, {}, `v1.${id}.${exp}.${mac.toUpperCase()}`]) {
      expect(readPartnerSession(bad, NOW), String(bad)).toBeNull();
    }
  });

  it("fails closed without a secret", () => {
    const v = signPartnerSession("clx123abc", NOW);
    vi.stubEnv("AUTH_SECRET", "");
    expect(readPartnerSession(v, NOW)).toBeNull();
    expect(() => signPartnerSession("clx123abc", NOW)).toThrow();
  });

  it("cookie options: httpOnly, lax, 30 days, path /", () => {
    expect(partnerCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 2592000 });
  });
});

describe("currentPartner", () => {
  it("returns the partner for a good cookie and an active row", async () => {
    jar.set(PARTNER_COOKIE, signPartnerSession("p1"));
    find.mockResolvedValue({ id: "p1", name: "Ahmad", email: "a@x.com", code: "ahmad", active: true });
    expect(await currentPartner()).toEqual({ id: "p1", name: "Ahmad", email: "a@x.com", code: "ahmad" });
  });

  it("a deactivated partner has no session", async () => {
    jar.set(PARTNER_COOKIE, signPartnerSession("p1"));
    find.mockResolvedValue({ id: "p1", name: "Ahmad", email: "a@x.com", code: "ahmad", active: false });
    expect(await currentPartner()).toBeNull();
    find.mockResolvedValue(null);
    expect(await currentPartner()).toBeNull();
  });

  it("no cookie, bad cookie, flag off or database error: null and no throw", async () => {
    expect(await currentPartner()).toBeNull();
    jar.set(PARTNER_COOKIE, "garbage");
    expect(await currentPartner()).toBeNull();
    expect(find).not.toHaveBeenCalled();
    jar.set(PARTNER_COOKIE, signPartnerSession("p1"));
    find.mockRejectedValue(new Error("db"));
    expect(await currentPartner()).toBeNull();
    vi.stubEnv("PARTNERS_ENABLED", "");
    find.mockClear();
    expect(await currentPartner()).toBeNull();
    expect(find).not.toHaveBeenCalled();
  });
});
