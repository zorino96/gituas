import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, { value: string; opts?: Record<string, unknown> }>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k)!.value } : undefined),
    set: (k: string, value: string, opts?: Record<string, unknown>) => void jar.set(k, { value, opts }),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ "accept-language": "en" }),
}));

type Row = { id: string; email: string; purpose: string; codeHash: string; name?: string; passwordHash?: string; ip: string | null; expiresAt: Date; createdAt: Date; usedAt: Date | null; attempts: number };
let rows: Row[] = [];
let seq = 0;
const userCreate = vi.fn();
const tenantCreate = vi.fn();
const partners: Record<string, { id: string; active: boolean }> = {};
vi.mock("@/lib/db", () => ({
  db: {
    user: { create: (a: unknown) => userCreate(a), findUnique: vi.fn() },
    tenant: { create: (a: unknown) => tenantCreate(a) },
    partner: { findUnique: async ({ where }: { where: { email: string } }) => partners[where.email] ?? null },
    emailCode: {
      findFirst: async ({ where }: { where: { email: string; purpose: string } }) => [...rows].filter((r) => r.email === where.email && r.purpose === where.purpose).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
      count: async ({ where }: { where: { email?: string; purpose?: string } }) => rows.filter((r) => (!where.email || r.email === where.email) && (!where.purpose || r.purpose === where.purpose)).length,
      create: async ({ data }: { data: Omit<Row, "id" | "createdAt" | "usedAt" | "attempts"> }) => {
        const r: Row = { ...data, id: `c${++seq}`, createdAt: new Date(), usedAt: null, attempts: 0 };
        rows.push(r);
        return r;
      },
      delete: async ({ where }: { where: { id: string } }) => void (rows = rows.filter((r) => r.id !== where.id)),
      updateMany: async ({ where, data }: { where: { id: string; usedAt?: null; attempts?: { lt: number } }; data: { attempts?: { increment: number }; usedAt?: Date } }) => {
        const r = rows.find((x) => x.id === where.id && (where.usedAt === undefined || x.usedAt === null) && (!where.attempts || x.attempts < where.attempts.lt));
        if (!r) return { count: 0 };
        if (data.attempts) r.attempts += data.attempts.increment;
        if (data.usedAt) r.usedAt = data.usedAt;
        return { count: 1 };
      },
      deleteMany: async ({ where }: { where: { email: string; purpose: string } }) => void (rows = rows.filter((r) => !(r.email === where.email && r.purpose === where.purpose))),
    },
  },
}));

const sendEmail = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
vi.mock("@/lib/mailer", async (orig) => ({ ...(await orig<typeof import("@/lib/mailer")>()), emailEnabled: true, sendEmail: (a: unknown) => sendEmail(a) }));

import { partnerLogoutAction, requestPartnerCodeAction, verifyPartnerCodeAction } from "@/app/partner/actions";
import { PARTNER_COOKIE, readPartnerSession } from "@/lib/partners/session";

const lastCode = () => /(\d{6})/.exec(String((sendEmail.mock.calls.at(-1)?.[0] as { text: string }).text))![1];

beforeEach(() => {
  jar.clear();
  rows = [];
  for (const k of Object.keys(partners)) delete partners[k];
  partners["ahmad@x.com"] = { id: "p1", active: true };
  partners["old@x.com"] = { id: "p2", active: false };
  vi.stubEnv("AUTH_SECRET", "test-secret-1");
  vi.stubEnv("PARTNERS_ENABLED", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("requestPartnerCodeAction", () => {
  it("answers the same for a known partner and for a stranger; mails only the partner", async () => {
    const known = await requestPartnerCodeAction({ email: "Ahmad@X.com " });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((sendEmail.mock.calls[0][0] as { to: string }).to).toBe("ahmad@x.com");
    const stranger = await requestPartnerCodeAction({ email: "nobody@x.com" });
    const inactive = await requestPartnerCodeAction({ email: "old@x.com" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(stranger).toEqual({ ok: true, email: "nobody@x.com" });
    expect(inactive).toEqual({ ok: true, email: "old@x.com" });
    expect(known).toEqual({ ok: true, email: "ahmad@x.com" });
    expect(Object.keys(known)).toEqual(Object.keys(stranger));
  });

  it("a second ask inside the cooldown gives the same answer and sends nothing more", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const again = await requestPartnerCodeAction({ email: "ahmad@x.com" });
    expect(again).toEqual({ ok: true, email: "ahmad@x.com" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("a mail that fails to send still gives the generic answer", async () => {
    sendEmail.mockResolvedValueOnce({ ok: false });
    expect(await requestPartnerCodeAction({ email: "ahmad@x.com" })).toEqual({ ok: true, email: "ahmad@x.com" });
  });

  it("a bad address is refused", async () => {
    const r = await requestPartnerCodeAction({ email: "not-an-email" });
    expect(r.ok).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("flag off: refuses and touches nothing", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    const r = await requestPartnerCodeAction({ email: "ahmad@x.com" });
    expect(r.ok).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });
});

describe("verifyPartnerCodeAction", () => {
  it("the right code sets a 30-day httpOnly session and creates no user or workspace", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const r = await verifyPartnerCodeAction({ email: "ahmad@x.com", code: lastCode() });
    expect(r.ok).toBe(true);
    const c = jar.get(PARTNER_COOKIE)!;
    expect(readPartnerSession(c.value)).toBe("p1");
    expect(c.opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 2592000 });
    expect(userCreate).not.toHaveBeenCalled();
    expect(tenantCreate).not.toHaveBeenCalled();
    expect(rows.filter((x) => x.purpose === "partner")).toHaveLength(0); // codes cleared
  });

  it("a wrong code fails and sets no cookie", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const wrong = lastCode() === "000000" ? "111111" : "000000";
    const r = await verifyPartnerCodeAction({ email: "ahmad@x.com", code: wrong });
    expect(r.ok).toBe(false);
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });

  it("an expired code fails", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const code = lastCode();
    rows[0].expiresAt = new Date(Date.now() - 1000);
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code })).ok).toBe(false);
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });

  it("a reused code fails", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const code = lastCode();
    const saved = rows.map((r) => ({ ...r }));
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code })).ok).toBe(true);
    jar.clear();
    rows = saved.map((r) => ({ ...r, usedAt: new Date() }));
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code })).ok).toBe(false);
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });

  it("a stranger's address fails", async () => {
    expect((await verifyPartnerCodeAction({ email: "nobody@x.com", code: "123456" })).ok).toBe(false);
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });

  it("a partner turned off after the code was sent gets no session", async () => {
    await requestPartnerCodeAction({ email: "ahmad@x.com" });
    const code = lastCode();
    partners["ahmad@x.com"].active = false;
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code })).ok).toBe(false);
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });

  it("flag off: refuses and touches nothing", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    expect((await verifyPartnerCodeAction({ email: "ahmad@x.com", code: "123456" })).ok).toBe(false);
    expect(jar.size).toBe(0);
  });
});

describe("partnerLogoutAction", () => {
  it("deletes the cookie", async () => {
    jar.set(PARTNER_COOKIE, { value: "x" });
    await partnerLogoutAction();
    expect(jar.has(PARTNER_COOKIE)).toBe(false);
  });
  it("flag off: does nothing", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    jar.set(PARTNER_COOKIE, { value: "x" });
    await partnerLogoutAction();
    expect(jar.has(PARTNER_COOKIE)).toBe(true);
  });
});
