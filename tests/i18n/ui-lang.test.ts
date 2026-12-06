import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: null as string | null,
  owned: [] as { id: string }[],
  stored: new Map<string, string>(),
  down: false,
}));

vi.mock("@/auth", () => ({ auth: async () => (m.user ? { user: { id: m.user } } : null) }));
vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findMany: vi.fn(async () => m.owned) },
    tenantUiLang: {
      findUnique: vi.fn(async ({ where }: { where: { tenantId: string } }) => {
        if (m.down) throw new Error("no table");
        const lang = m.stored.get(where.tenantId);
        return lang ? { lang } : null;
      }),
      upsert: vi.fn(async ({ where, create }: { where: { tenantId: string }; create: { lang: string } }) => {
        if (m.down) throw new Error("no table");
        m.stored.set(where.tenantId, create.lang);
      }),
    },
  },
}));

import { db } from "@/lib/db";
import { rememberUiLang, syncUiLang } from "@/lib/i18n/ui-lang";

beforeEach(() => {
  m.user = null;
  m.owned = [];
  m.stored.clear();
  m.down = false;
  vi.mocked(db.tenantUiLang.upsert).mockClear();
});

describe("rememberUiLang", () => {
  it("remembers the language for every shop workspace the signed-in person owns", async () => {
    m.user = "u1";
    m.owned = [{ id: "t1" }, { id: "t2" }];
    await rememberUiLang("ar");
    expect([...m.stored.entries()]).toEqual([["t1", "ar"], ["t2", "ar"]]);
  });

  it("does nothing for a signed-out visitor or an unknown language", async () => {
    m.owned = [{ id: "t1" }];
    await rememberUiLang("en");
    expect(m.stored.size).toBe(0);
    m.user = "u1";
    await rememberUiLang("xx" as never);
    expect(m.stored.size).toBe(0);
  });

  it("never throws when the table is not there yet", async () => {
    m.user = "u1";
    m.owned = [{ id: "t1" }];
    m.down = true;
    await expect(rememberUiLang("en")).resolves.toBeUndefined();
  });
});

describe("syncUiLang", () => {
  it("writes only when the stored language is missing or different", async () => {
    await syncUiLang("t1", "en");
    expect(m.stored.get("t1")).toBe("en");
    await syncUiLang("t1", "en");
    expect(db.tenantUiLang.upsert).toHaveBeenCalledTimes(1);
    await syncUiLang("t1", "ckb");
    expect(m.stored.get("t1")).toBe("ckb");
  });

  it("never throws", async () => {
    m.down = true;
    await expect(syncUiLang("t1", "en")).resolves.toBeUndefined();
  });
});
