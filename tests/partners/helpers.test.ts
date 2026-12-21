import { afterEach, describe, expect, it, vi } from "vitest";

const find = vi.fn();
vi.mock("@/lib/db", () => ({ db: { user: { findUnique: (...a: unknown[]) => find(...a) } } }));

import { cleanCode, refLink, suggestCode } from "@/lib/partners/code";
import { baghdadDay, baghdadMonth, lastMonths, refCookieOptions, refDayCookieOptions } from "@/lib/partners/cookies";
import { partnersEnabled } from "@/lib/partners/flag";
import { isPlatformOwnerEmail, isPlatformOwnerUser } from "@/lib/partners/owner";

afterEach(() => {
  vi.unstubAllEnvs();
  find.mockReset();
});

describe("flag", () => {
  it("is on only for exactly 1", () => {
    expect(partnersEnabled()).toBe(false);
    for (const v of ["0", "true", "", " 1", "yes"]) {
      vi.stubEnv("PARTNERS_ENABLED", v);
      expect(partnersEnabled(), v).toBe(false);
    }
    vi.stubEnv("PARTNERS_ENABLED", "1");
    expect(partnersEnabled()).toBe(true);
  });
});

describe("cleanCode", () => {
  it("accepts valid shapes and lowercases", () => {
    expect(cleanCode("abc")).toBe("abc");
    expect(cleanCode("  Ahmad-2  ")).toBe("ahmad-2");
    expect(cleanCode("a".repeat(32))).toBe("a".repeat(32));
  });
  it("refuses bad shapes", () => {
    for (const bad of ["ab", "a".repeat(33), "has space", "کوردی", "-abc", "abc-", "a_b_c", "a/b/c", "", null, undefined, 5]) {
      expect(cleanCode(bad), String(bad)).toBeNull();
    }
  });
});

describe("suggestCode", () => {
  it("makes a slug from a Latin name", () => {
    expect(suggestCode("Ahmad Ali")).toBe("ahmad-ali");
    expect(suggestCode("Élodie  D'Arc!")).toBe("elodie-d-arc");
  });
  it("falls back for non-Latin or too short names", () => {
    expect(suggestCode("ئەحمەد")).toBe("partner");
    expect(suggestCode("Al")).toBe("partner");
    expect(suggestCode("")).toBe("partner");
  });
  it("adds a number when taken", () => {
    expect(suggestCode("Ahmad", ["ahmad"])).toBe("ahmad-2");
    expect(suggestCode("Ahmad", new Set(["ahmad", "ahmad-2"]))).toBe("ahmad-3");
    expect(suggestCode("ئەحمەد", ["partner"])).toBe("partner-2");
  });
  it("always gives a valid code", () => {
    expect(cleanCode(suggestCode("x".repeat(80), ["x".repeat(24)]))).not.toBeNull();
  });
  it("builds the link", () => {
    expect(refLink("ahmad")).toBe("https://gituas.com/r/ahmad");
  });
});

describe("Baghdad calendar", () => {
  it("rolls the day at 21:00 UTC", () => {
    expect(baghdadDay(new Date("2026-12-20T20:59:59Z"))).toBe("2026-12-20");
    expect(baghdadDay(new Date("2026-12-20T21:00:00Z"))).toBe("2026-12-21");
  });
  it("rolls the month and year", () => {
    expect(baghdadMonth(new Date("2026-12-31T21:00:00Z"))).toBe("2027-01");
    expect(baghdadMonth(new Date("2026-12-31T20:59:00Z"))).toBe("2026-12");
  });
  it("lists the last 12 months over a year end", () => {
    const m = lastMonths(new Date("2027-02-10T00:00:00Z"), 12);
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2026-03");
    expect(m[10]).toBe("2027-01");
    expect(m[11]).toBe("2027-02");
  });
  it("cookie options", () => {
    expect(refCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 60 });
    expect(refDayCookieOptions().maxAge).toBe(60 * 60 * 25);
  });
});

describe("platform owner", () => {
  it("pure check", () => {
    expect(isPlatformOwnerEmail("a@b.com", undefined)).toBe(false);
    expect(isPlatformOwnerEmail("a@b.com", "")).toBe(false);
    expect(isPlatformOwnerEmail("", "")).toBe(false);
    expect(isPlatformOwnerEmail(" A@B.com ", "a@b.COM")).toBe(true);
    expect(isPlatformOwnerEmail("x@b.com", "a@b.com")).toBe(false);
  });
  it("user check needs flag, env, same verified e-mail", async () => {
    find.mockResolvedValue({ email: "Owner@x.com", emailVerified: new Date() });
    expect(await isPlatformOwnerUser("u1")).toBe(false);
    vi.stubEnv("PARTNERS_ENABLED", "1");
    expect(await isPlatformOwnerUser("u1")).toBe(false); // env unset
    expect(find).not.toHaveBeenCalled();
    vi.stubEnv("PLATFORM_OWNER_EMAIL", " owner@x.com ");
    expect(await isPlatformOwnerUser("u1")).toBe(true);
    find.mockResolvedValue({ email: "owner@x.com", emailVerified: null });
    expect(await isPlatformOwnerUser("u1")).toBe(false);
    find.mockResolvedValue({ email: "other@x.com", emailVerified: new Date() });
    expect(await isPlatformOwnerUser("u1")).toBe(false);
    find.mockRejectedValue(new Error("db down"));
    expect(await isPlatformOwnerUser("u1")).toBe(false);
    expect(await isPlatformOwnerUser(null)).toBe(false);
  });
});
