import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ default: () => ({ handlers: {}, auth: {}, signIn: {}, signOut: {} }) }));
vi.mock("next-auth/providers/github", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/google", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/credentials", () => ({ default: () => ({}) }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("@/lib/password", () => ({ normalizeEmail: (s: string) => s, verifyPassword: async () => false }));
vi.mock("@/lib/workspace/birth", () => ({ regionOfRequest: async () => "unknown", keepSignupSource: async () => {} }));

const attribute = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/partners/attribute", () => ({ attributeNewWorkspace: (...a: unknown[]) => attribute(...a) }));

const tenantFindFirst = vi.fn();
const tenantCreate = vi.fn();
const membershipUpsert = vi.fn();
const tx = {
  $executeRaw: vi.fn(async () => 0),
  tenant: { findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
};
vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findFirst: (a: unknown) => tenantFindFirst(a), create: (a: unknown) => tenantCreate(a) },
    membership: { upsert: (a: unknown) => membershipUpsert(a) },
    $transaction: async (fn: (t: typeof tx) => Promise<string>) => fn(tx),
  },
}));

import { ensureWorkspace } from "@/auth";
import { ensureShop } from "@/lib/shop/ensure-shop";

beforeEach(() => {
  tenantFindFirst.mockReset();
  tenantCreate.mockReset();
  attribute.mockClear();
  tx.tenant.findMany.mockReset();
  tx.tenant.update.mockReset();
  tx.tenant.create.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe("ensureWorkspace hook", () => {
  it("calls the hook exactly once when it creates the workspace", async () => {
    tenantFindFirst.mockResolvedValueOnce(null);
    tenantCreate.mockResolvedValueOnce({ id: "t-new" });
    expect(await ensureWorkspace("user-12345678", "Shop")).toEqual({ id: "t-new" });
    expect(attribute).toHaveBeenCalledTimes(1);
    expect(attribute).toHaveBeenCalledWith("t-new", "user-12345678");
  });

  it("never for an existing workspace", async () => {
    tenantFindFirst.mockResolvedValueOnce({ id: "t-old" });
    expect(await ensureWorkspace("user-12345678")).toEqual({ id: "t-old" });
    expect(attribute).not.toHaveBeenCalled();
  });

  it("never in the concurrent-create branch", async () => {
    tenantFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "t-other" });
    tenantCreate.mockRejectedValueOnce(new Error("unique"));
    expect(await ensureWorkspace("user-12345678")).toEqual({ id: "t-other" });
    expect(attribute).not.toHaveBeenCalled();
  });

  it("a throwing hook still returns the workspace", async () => {
    tenantFindFirst.mockResolvedValueOnce(null);
    tenantCreate.mockResolvedValueOnce({ id: "t-new" });
    attribute.mockRejectedValueOnce(new Error("boom"));
    expect(await ensureWorkspace("user-12345678")).toEqual({ id: "t-new" });
  });
});

describe("ensureShop hook", () => {
  it("a reused spare workspace is not attributed", async () => {
    tx.tenant.findMany.mockResolvedValue([{ id: "spare", kindChosen: false }]);
    tx.tenant.update.mockResolvedValue({ id: "spare" });
    expect(await ensureShop("u1")).toBe("spare");
    expect(attribute).not.toHaveBeenCalled();
  });

  it("an existing shop is not attributed", async () => {
    tx.tenant.findMany.mockResolvedValue([{ id: "shop", kindChosen: true }]);
    expect(await ensureShop("u1")).toBe("shop");
    expect(attribute).not.toHaveBeenCalled();
  });

  it("a new create calls the hook once, after the transaction", async () => {
    tx.tenant.findMany.mockResolvedValue([]);
    tx.tenant.create.mockResolvedValue({ id: "fresh" });
    expect(await ensureShop("u1")).toBe("fresh");
    expect(attribute).toHaveBeenCalledTimes(1);
    expect(attribute).toHaveBeenCalledWith("fresh", "u1");
    expect(tx.auditLog.create.mock.invocationCallOrder[0]).toBeLessThan(attribute.mock.invocationCallOrder[0]);
  });

  it("a throwing hook still returns the id", async () => {
    tx.tenant.findMany.mockResolvedValue([]);
    tx.tenant.create.mockResolvedValue({ id: "fresh" });
    attribute.mockRejectedValueOnce(new Error("boom"));
    expect(await ensureShop("u1")).toBe("fresh");
  });
});
