import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The owner's Partners page and actions: visible only to the platform owner (PLATFORM_OWNER_EMAIL, verified e-mail, flag on).

let session: { user: { id: string } } | null = null;
let lang = "en";
const users: Record<string, { email: string; emailVerified: Date | null }> = {
  owner: { email: "Boss@Example.com", emailVerified: new Date("2026-01-01") },
  other: { email: "someone@example.com", emailVerified: new Date("2026-01-01") },
  unverified: { email: "boss@example.com", emailVerified: null },
};
type P = { id: string; name: string; email: string; code: string; active: boolean; createdAt: Date };
let partners: P[] = [];
let seq = 0;
const writes = vi.fn();

vi.mock("@/auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (k === "gm_lang" ? { value: lang } : undefined) }),
  headers: async () => new Headers({ "accept-language": "en" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  },
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));
vi.mock("@/app/partner/partner.css", () => ({}));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: async (a: { where: { id: string } }) => users[a.where.id] ?? null },
    partner: {
      findMany: async () => partners.map((p) => ({ ...p })),
      findFirst: async (a: { where: { OR: { email?: string; code?: string }[] } }) => partners.find((p) => a.where.OR.some((c) => (c.email && c.email === p.email) || (c.code && c.code === p.code))) ?? null,
      create: async (a: { data: { name: string; email: string; code: string } }) => {
        writes("create", a.data);
        const p: P = { id: `p${++seq}`, active: true, createdAt: new Date(), ...a.data };
        partners.push(p);
        return p;
      },
      updateMany: async (a: { where: { id: string }; data: Record<string, unknown> }) => {
        writes("update", a.data);
        const p = partners.find((x) => x.id === a.where.id);
        if (!p) return { count: 0 };
        Object.assign(p, a.data);
        return { count: 1 };
      },
    },
    partnerClick: { findMany: async () => [] },
    tenant: { findMany: async () => [] },
    invoice: { findMany: async () => [] },
  },
}));

import { createPartnerAction, setPartnerActiveAction } from "@/app/app/partners/actions";
import OwnerPartnersPage from "@/app/app/partners/page";

const is404 = { digest: expect.stringContaining("404") };

beforeEach(() => {
  process.env.PARTNERS_ENABLED = "1";
  process.env.PLATFORM_OWNER_EMAIL = "boss@example.com";
  session = { user: { id: "owner" } };
  lang = "en";
  partners = [{ id: "p0", name: "Old", email: "old@x.com", code: "old-one", active: true, createdAt: new Date("2026-12-01") }];
  seq = 0;
  writes.mockClear();
});
afterEach(() => {
  delete process.env.PARTNERS_ENABLED;
  delete process.env.PLATFORM_OWNER_EMAIL;
});

describe("/app/partners gate", () => {
  it("the owner (any letter case of the e-mail) sees the page", async () => {
    const html = renderToStaticMarkup(await OwnerPartnersPage());
    expect(html).toContain("Add a partner");
    expect(html).toContain("old-one");
    expect(html).toContain("old@x.com");
  });

  it("PLATFORM_OWNER_EMAIL unset (or empty): nobody sees it, not even the matching user", async () => {
    delete process.env.PLATFORM_OWNER_EMAIL;
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
    process.env.PLATFORM_OWNER_EMAIL = "  ";
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
  });

  it("another signed-in user, an unverified e-mail and a signed-out visitor get 404", async () => {
    session = { user: { id: "other" } };
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
    session = { user: { id: "unverified" } };
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
    session = null;
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
  });

  it("flag off (unset or 0): 404 even for the owner", async () => {
    delete process.env.PARTNERS_ENABLED;
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
    process.env.PARTNERS_ENABLED = "0";
    await expect(OwnerPartnersPage()).rejects.toMatchObject(is404);
  });

  it("renders in Kurdish and Arabic too, with the e-mail and code left to right", async () => {
    for (const l of ["ckb", "ar"]) {
      lang = l;
      const html = renderToStaticMarkup(await OwnerPartnersPage());
      expect(html).toContain('<bdi dir="ltr" class="pt-ltr">old-one</bdi>');
      expect(html).toContain('<bdi dir="ltr" class="pt-ltr">old@x.com</bdi>');
    }
  });
});

describe("owner actions", () => {
  it("refuse a non-owner, a signed-out call and a forged call, and write nothing", async () => {
    for (const s of [{ user: { id: "other" } }, { user: { id: "unverified" } }, null]) {
      session = s;
      expect((await createPartnerAction({ name: "A", email: "a@b.com", code: "abc" })).ok).toBe(false);
      expect((await setPartnerActiveAction("p0", false)).ok).toBe(false);
    }
    delete process.env.PARTNERS_ENABLED;
    session = { user: { id: "owner" } };
    expect((await createPartnerAction({ name: "A", email: "a@b.com", code: "abc" })).ok).toBe(false);
    expect((await setPartnerActiveAction("p0", false)).ok).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    expect(partners).toHaveLength(1);
    expect(partners[0].active).toBe(true);
  });

  it("creates a partner with the e-mail lowercased and the code cleaned", async () => {
    const r = await createPartnerAction({ name: "  Ahmad  ", email: " Ahmad@Partner.COM ", code: " Ahmad-Ads " });
    expect(r).toEqual({ ok: true });
    expect(partners[1]).toMatchObject({ name: "Ahmad", email: "ahmad@partner.com", code: "ahmad-ads", active: true });
  });

  it("a taken code or a taken e-mail is an error, not a second row and not a crash", async () => {
    const a = await createPartnerAction({ name: "X", email: "new@x.com", code: "OLD-ONE" });
    expect(a).toMatchObject({ ok: false, field: "code" });
    const b = await createPartnerAction({ name: "X", email: "OLD@x.com", code: "fresh-code" });
    expect(b.ok).toBe(false);
    expect(partners).toHaveLength(1);
    expect(writes).not.toHaveBeenCalled();
  });

  it("the unique index has the final word when two presses race", async () => {
    const { db } = await import("@/lib/db");
    const create = vi.spyOn(db.partner, "create").mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    const r = await createPartnerAction({ name: "Race", email: "race@x.com", code: "race-code" });
    expect(r).toMatchObject({ ok: false, field: "code" });
    create.mockRestore();
  });

  it("refuses a bad name, e-mail or code", async () => {
    expect(await createPartnerAction({ name: "", email: "a@b.com", code: "abc" })).toMatchObject({ ok: false, field: "name" });
    expect(await createPartnerAction({ name: "x".repeat(81), email: "a@b.com", code: "abc" })).toMatchObject({ ok: false, field: "name" });
    expect(await createPartnerAction({ name: "A", email: "not-an-email", code: "abc" })).toMatchObject({ ok: false, field: "email" });
    expect(await createPartnerAction({ name: "A", email: "a@b.com", code: "a b" })).toMatchObject({ ok: false, field: "code" });
    expect(await createPartnerAction({ name: "A", email: "a@b.com", code: "ab" })).toMatchObject({ ok: false, field: "code" });
    expect(writes).not.toHaveBeenCalled();
  });

  it("deactivate flips active only, and can be undone", async () => {
    const before = { ...partners[0] };
    expect(await setPartnerActiveAction("p0", false)).toEqual({ ok: true });
    expect(writes).toHaveBeenCalledWith("update", { active: false });
    expect(partners[0]).toEqual({ ...before, active: false });
    expect(await setPartnerActiveAction("p0", true)).toEqual({ ok: true });
    expect(partners[0].active).toBe(true);
  });

  it("an unknown id or a wrong type changes nothing", async () => {
    expect((await setPartnerActiveAction("nope", false)).ok).toBe(false);
    expect((await setPartnerActiveAction("p0", "yes" as unknown as boolean)).ok).toBe(false);
    expect(partners[0].active).toBe(true);
  });
});
