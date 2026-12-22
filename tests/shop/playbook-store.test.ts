import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  upsert: vi.fn(),
  updateMany: vi.fn(),
  storeFind: vi.fn(),
  storeMany: vi.fn(),
  msgDelete: vi.fn(),
  credCount: vi.fn(),
  plan: vi.fn(),
  purge: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    shopPlaybook: { findFirst: h.findFirst, findUnique: h.findUnique, upsert: h.upsert, updateMany: h.updateMany },
    store: { findFirst: h.storeFind, findMany: h.storeMany },
    conversationMessage: { deleteMany: h.msgDelete },
    oAuthCredential: { count: h.credCount },
  },
}));
vi.mock("@/lib/shop/tenant-plans", () => ({ workspacePlan: h.plan }));
vi.mock("@/lib/chat/store", () => ({ purgeBuyerData: h.purge }));

import { Prisma } from "@/generated/prisma/client";
import { forgetStoredMessages } from "@/lib/shop/forget";
import { loadPlaybook, playbookPromptLines, resetPlaybook } from "@/lib/shop/playbook/store";

const DATA = { v: 1, questions: ["price"], styles: [], tips: [], peakHours: [], stats: { messages: 30, orderChats: 0 } };

beforeEach(() => {
  vi.resetAllMocks();
  process.env.PLAYBOOK_ENABLED = "1";
  h.storeFind.mockResolvedValue({ id: "s1" });
  h.storeMany.mockResolvedValue([{ id: "s1" }]);
  h.msgDelete.mockResolvedValue({ count: 3 });
  h.credCount.mockResolvedValue(1);
  h.plan.mockResolvedValue({ name: "FREE" });
  h.purge.mockResolvedValue(undefined);
});
afterEach(() => {
  delete process.env.PLAYBOOK_ENABLED;
  vi.useRealTimers();
});

describe("loadPlaybook", () => {
  it("reads only the tenant's row and cleans the data", async () => {
    h.findFirst.mockResolvedValue({ data: DATA, source: "rules", basedOn: 30, generatedAt: null, resetAt: null });
    expect(await loadPlaybook("t1", "s1")).toEqual({ data: DATA, source: "rules", basedOn: 30, generatedAt: null, resetAt: null });
    expect(h.findFirst).toHaveBeenCalledWith({ where: { storeId: "s1", tenantId: "t1" } });
  });

  it("gives null for no row or a database error", async () => {
    h.findFirst.mockResolvedValue(null);
    expect(await loadPlaybook("t1", "s1")).toBeNull();
    h.findFirst.mockRejectedValue(new Error("no table"));
    expect(await loadPlaybook("t1", "s1")).toBeNull();
  });
});

describe("playbookPromptLines", () => {
  it("makes no database call with the flag off", async () => {
    delete process.env.PLAYBOOK_ENABLED;
    expect(await playbookPromptLines("s1")).toEqual([]);
    expect(h.findUnique).not.toHaveBeenCalled();
  });

  it("gives the lines, and nothing on an error", async () => {
    h.findUnique.mockResolvedValue({ data: DATA });
    expect(await playbookPromptLines("s1")).toEqual(["Buyers here often ask about the price."]);
    h.findUnique.mockRejectedValue(new Error("no table"));
    expect(await playbookPromptLines("s1")).toEqual([]);
  });
});

describe("resetPlaybook", () => {
  it("empties the data and waits one cadence", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    expect(await resetPlaybook("t1", "s1")).toBe(true);
    const reset = { data: Prisma.DbNull, resetAt: new Date("2026-01-01T00:00:00Z"), nextAt: new Date("2026-01-08T00:00:00Z") };
    expect(h.upsert).toHaveBeenCalledWith({ where: { storeId: "s1" }, create: { storeId: "s1", tenantId: "t1", ...reset }, update: reset });
  });

  it("refuses another tenant's store", async () => {
    h.storeFind.mockResolvedValue(null);
    expect(await resetPlaybook("t2", "s1")).toBe(false);
    expect(h.upsert).not.toHaveBeenCalled();
  });
});

describe("erasure", () => {
  it("clears the tenant's playbooks and returns the same count", async () => {
    expect(await forgetStoredMessages("t1", "TELEGRAM", "99")).toBe(3);
    expect(h.updateMany).toHaveBeenCalledWith({ where: { tenantId: "t1" }, data: { data: Prisma.DbNull, resetAt: expect.any(Date) } });
  });

  it("is not broken by a missing table", async () => {
    h.updateMany.mockRejectedValue(new Error("no table"));
    expect(await forgetStoredMessages("t1", "TELEGRAM", "99")).toBe(3);
  });
});
