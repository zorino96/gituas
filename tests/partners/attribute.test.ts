import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieGet = vi.fn();
const cookieDelete = vi.fn();
const cookiesFn = vi.fn(async () => ({ get: cookieGet, delete: cookieDelete }));
vi.mock("next/headers", () => ({ cookies: () => cookiesFn(), headers: async () => new Headers() }));

const partnerFind = vi.fn();
const userFind = vi.fn();
const tenantUpdateMany = vi.fn();
const executeRaw = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    partner: { findUnique: (a: unknown) => partnerFind(a) },
    user: { findUnique: (a: unknown) => userFind(a) },
    tenant: { updateMany: (a: unknown) => tenantUpdateMany(a) },
    $executeRaw: (...a: unknown[]) => executeRaw(...a),
  },
}));

import { attributeNewWorkspace } from "@/lib/partners/attribute";

const dbCalls = () => partnerFind.mock.calls.length + userFind.mock.calls.length + tenantUpdateMany.mock.calls.length + executeRaw.mock.calls.length;

beforeEach(() => {
  vi.stubEnv("PARTNERS_ENABLED", "1");
  cookieGet.mockReturnValue({ value: "ahmad" });
  partnerFind.mockResolvedValue({ id: "p1", active: true, email: "ahmad@x.com" });
  userFind.mockResolvedValue({ createdAt: new Date(Date.now() - 60_000), email: "new@y.com" });
  tenantUpdateMany.mockResolvedValue({ count: 1 });
  executeRaw.mockResolvedValue(1);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("attributeNewWorkspace", () => {
  it("flag off: no cookie read and no database call", async () => {
    vi.stubEnv("PARTNERS_ENABLED", "");
    await attributeNewWorkspace("t1", "u1");
    expect(cookiesFn).not.toHaveBeenCalled();
    expect(dbCalls()).toBe(0);
  });

  it("no cookie or a bad one: no database call", async () => {
    for (const v of [undefined, { value: "" }, { value: "A B" }, { value: "x" }, { value: "-abc" }]) {
      cookieGet.mockReturnValue(v);
      await attributeNewWorkspace("t1", "u1");
    }
    expect(dbCalls()).toBe(0);
  });

  it("valid cookie and new user: set once, with referredAt, only where still empty", async () => {
    await attributeNewWorkspace("t1", "u1");
    expect(tenantUpdateMany).toHaveBeenCalledTimes(1);
    const arg = tenantUpdateMany.mock.calls[0][0] as { where: unknown; data: { referredByPartnerId: string; referredAt: Date } };
    expect(arg.where).toEqual({ id: "t1", referredByPartnerId: null });
    expect(arg.data.referredByPartnerId).toBe("p1");
    expect(arg.data.referredAt).toBeInstanceOf(Date);
    expect(cookieDelete).toHaveBeenCalledWith("gituas_ref");
  });

  it("the workspace gets the partner's next number, once, in one statement that only fills an empty number", async () => {
    await attributeNewWorkspace("t1", "u1");
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join("?");
    expect(sql).toContain('"referralSeq" = (SELECT COALESCE(MAX(t."referralSeq"), 0) + 1');
    expect(sql).toContain('"referralSeq" IS NULL');
    expect(values).toEqual(["p1", "t1", "p1"]);
  });

  it("a number that clashes (two sign-ups at once) is tried again with the new highest number", async () => {
    executeRaw.mockRejectedValueOnce(new Error("unique constraint")).mockResolvedValue(1);
    await attributeNewWorkspace("t1", "u1");
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });

  it("a number that cannot be given never costs the sign-up anything", async () => {
    executeRaw.mockRejectedValue(new Error("column does not exist"));
    await expect(attributeNewWorkspace("t1", "u1")).resolves.toBeUndefined();
    expect(executeRaw).toHaveBeenCalledTimes(4);
    expect(tenantUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("a second call changes nothing (already set: updateMany matches 0), and takes no number", async () => {
    tenantUpdateMany.mockResolvedValue({ count: 0 });
    await attributeNewWorkspace("t1", "u1");
    expect(cookieDelete).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
    const arg = tenantUpdateMany.mock.calls[0][0] as { where: { referredByPartnerId: null } };
    expect(arg.where.referredByPartnerId).toBeNull();
  });

  it("an account older than 60 minutes is not attributed", async () => {
    userFind.mockResolvedValue({ createdAt: new Date(Date.now() - 61 * 60_000), email: "old@y.com" });
    await attributeNewWorkspace("t1", "u1");
    expect(tenantUpdateMany).not.toHaveBeenCalled();
  });

  it("an inactive or unknown partner is not attributed", async () => {
    partnerFind.mockResolvedValue({ id: "p1", active: false, email: "a@x.com" });
    await attributeNewWorkspace("t1", "u1");
    partnerFind.mockResolvedValue(null);
    await attributeNewWorkspace("t1", "u1");
    expect(tenantUpdateMany).not.toHaveBeenCalled();
  });

  it("the partner's own e-mail is not attributed", async () => {
    userFind.mockResolvedValue({ createdAt: new Date(), email: " Ahmad@X.com " });
    await attributeNewWorkspace("t1", "u1");
    expect(tenantUpdateMany).not.toHaveBeenCalled();
  });

  it("a failing step resolves quietly", async () => {
    for (const fail of [partnerFind, userFind, tenantUpdateMany]) {
      fail.mockRejectedValueOnce(new Error("db down"));
      await expect(attributeNewWorkspace("t1", "u1")).resolves.toBeUndefined();
    }
    cookiesFn.mockRejectedValueOnce(new Error("outside a request"));
    await expect(attributeNewWorkspace("t1", "u1")).resolves.toBeUndefined();
  });

  it("a cookie delete that throws still resolves", async () => {
    cookieDelete.mockImplementationOnce(() => {
      throw new Error("Cookies can only be modified in a Server Action or Route Handler");
    });
    await expect(attributeNewWorkspace("t1", "u1")).resolves.toBeUndefined();
    expect(tenantUpdateMany).toHaveBeenCalledTimes(1);
  });
});
