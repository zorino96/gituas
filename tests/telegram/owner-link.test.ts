import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory Store row, so the single-use and expiry rules are tested against real state changes.
type Row = { id: string; tenantId: string; tgBotId: string | null; tgBotUsername: string | null; tgOwnerChatId: string | null; tgOwnerAlerts: unknown; tgOwnerLinkHash: string | null; tgOwnerLinkExp: Date | null; tgOwnerLinkedAt: Date | null };
const h = vi.hoisted(() => ({ row: null as unknown as Record<string, unknown>, updates: [] as unknown[] }));
const db = vi.hoisted(() => ({
  store: {
    findFirst: vi.fn(async () => h.row),
    findUnique: vi.fn(async () => ({ ...h.row })),
    update: vi.fn(async (a: { data: Record<string, unknown> }) => {
      h.updates.push(a.data);
      Object.assign(h.row, a.data);
      return h.row;
    }),
    updateMany: vi.fn(async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const w = a.where as { tgOwnerLinkHash?: string; tgOwnerLinkExp?: { gt: Date }; tgOwnerChatId?: string };
      const r = h.row as unknown as Row;
      if (w.tgOwnerLinkHash !== undefined && r.tgOwnerLinkHash !== w.tgOwnerLinkHash) return { count: 0 };
      if (w.tgOwnerLinkExp && !(r.tgOwnerLinkExp && r.tgOwnerLinkExp > w.tgOwnerLinkExp.gt)) return { count: 0 };
      if (w.tgOwnerChatId !== undefined && r.tgOwnerChatId !== w.tgOwnerChatId) return { count: 0 };
      h.updates.push(a.data);
      Object.assign(h.row, a.data);
      return { count: 1 };
    }),
  },
}));
vi.mock("@/lib/db", () => ({ db }));

import { consumeOwnerLink, createOwnerLink, ownerAlertState, setOwnerKinds, unlinkOwner } from "@/lib/telegram/owner-link";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const codeOf = (link: string) => new URL(link).searchParams.get("start")!.replace(/^own_/, "");

beforeEach(() => {
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  h.updates = [];
  h.row = { id: "s1", tenantId: "t1", tgBotId: "42", tgBotUsername: "shop_bot", tgOwnerChatId: null, tgOwnerAlerts: null, tgOwnerLinkHash: null, tgOwnerLinkExp: null, tgOwnerLinkedAt: null };
  vi.clearAllMocks();
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("createOwnerLink", () => {
  it("stores only the sha256 and a 15 minute expiry, and returns the deep link and a QR", async () => {
    const now = new Date("2026-12-21T10:00:00Z");
    const r = await createOwnerLink("s1", "t1", now);
    if (!r.ok) throw new Error("expected ok");
    const code = codeOf(r.link);
    expect(r.link).toMatch(/^https:\/\/t\.me\/shop_bot\?start=own_[A-Za-z0-9_-]{32}$/);
    expect(r.expiresAt.getTime()).toBe(now.getTime() + 15 * 60_000);
    expect(r.qr.path.length).toBeGreaterThan(10);
    expect((h.row as unknown as Row).tgOwnerLinkHash).toBe(sha(code));
    for (const u of h.updates) expect(JSON.stringify(u)).not.toContain(code);
  });
  it("a second press replaces the first code", async () => {
    const a = await createOwnerLink("s1", "t1");
    const b = await createOwnerLink("s1", "t1");
    if (!a.ok || !b.ok) throw new Error("expected ok");
    expect(codeOf(a.link)).not.toBe(codeOf(b.link));
    expect(await consumeOwnerLink("s1", codeOf(a.link), "555")).toEqual({ status: "invalid" });
    expect((await consumeOwnerLink("s1", codeOf(b.link), "555")).status).toBe("linked");
  });
  it("is refused with the flag off, without a bot, and touches nothing", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    expect(await createOwnerLink("s1", "t1")).toEqual({ ok: false, reason: "off" });
    expect(db.store.findFirst).not.toHaveBeenCalled();
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    (h.row as unknown as Row).tgBotUsername = null;
    expect(await createOwnerLink("s1", "t1")).toEqual({ ok: false, reason: "no_bot" });
  });
});

describe("consumeOwnerLink", () => {
  it("a valid code links the chat once, clears the code and reports the bot", async () => {
    const r = await createOwnerLink("s1", "t1");
    if (!r.ok) throw new Error("expected ok");
    const out = await consumeOwnerLink("s1", codeOf(r.link), "555");
    expect(out).toEqual({ status: "linked", previousChatId: null, botUsername: "shop_bot" });
    const row = h.row as unknown as Row;
    expect(row.tgOwnerChatId).toBe("555");
    expect(row.tgOwnerLinkHash).toBeNull();
    expect(row.tgOwnerLinkExp).toBeNull();
    expect(row.tgOwnerLinkedAt).toBeInstanceOf(Date);
  });
  it("a wrong code writes nothing", async () => {
    await createOwnerLink("s1", "t1");
    h.updates = [];
    expect(await consumeOwnerLink("s1", "x".repeat(32), "555")).toEqual({ status: "invalid" });
    expect(await consumeOwnerLink("s1", "short", "555")).toEqual({ status: "invalid" });
    expect(h.updates).toEqual([]);
    expect((h.row as unknown as Row).tgOwnerChatId).toBeNull();
  });
  it("an expired code is refused", async () => {
    const r = await createOwnerLink("s1", "t1", new Date(Date.now() - 16 * 60_000));
    if (!r.ok) throw new Error("expected ok");
    expect(await consumeOwnerLink("s1", codeOf(r.link), "555")).toEqual({ status: "expired" });
    expect((h.row as unknown as Row).tgOwnerChatId).toBeNull();
  });
  it("a reused code is refused (single use)", async () => {
    const r = await createOwnerLink("s1", "t1");
    if (!r.ok) throw new Error("expected ok");
    const code = codeOf(r.link);
    expect((await consumeOwnerLink("s1", code, "555")).status).toBe("linked");
    expect((await consumeOwnerLink("s1", code, "999")).status).toBe("no_code");
    expect((h.row as unknown as Row).tgOwnerChatId).toBe("555");
  });
  it("two racing consumes link once", async () => {
    const r = await createOwnerLink("s1", "t1");
    if (!r.ok) throw new Error("expected ok");
    const code = codeOf(r.link);
    // Both read the row before either wrote: the atomic update lets only one through.
    const snapshot = { ...(h.row as object) };
    db.store.findUnique.mockResolvedValueOnce(snapshot as never).mockResolvedValueOnce(snapshot as never);
    const [a, b] = await Promise.all([consumeOwnerLink("s1", code, "111"), consumeOwnerLink("s1", code, "222")]);
    expect([a.status, b.status].sort()).toEqual(["invalid", "linked"]);
  });
  it("tells the caller which chat was replaced", async () => {
    (h.row as unknown as Row).tgOwnerChatId = "old";
    const r = await createOwnerLink("s1", "t1");
    if (!r.ok) throw new Error("expected ok");
    expect(await consumeOwnerLink("s1", codeOf(r.link), "new")).toMatchObject({ status: "linked", previousChatId: "old" });
  });
  it("no code waiting reads as no_code", async () => {
    expect(await consumeOwnerLink("s1", "a".repeat(32), "555")).toEqual({ status: "no_code" });
  });
});

describe("state, switches, unlink", () => {
  it("state never carries the chat id, switches merge, unlink clears", async () => {
    (h.row as unknown as Row).tgOwnerChatId = "555";
    const s = await ownerAlertState("s1");
    expect(s).toMatchObject({ linked: true, botUsername: "shop_bot", kinds: { needs_you: true, order: true, fault: true, plan: true } });
    expect(JSON.stringify(s)).not.toContain("555");
    expect(await setOwnerKinds("s1", { order: false })).toEqual({ needs_you: true, order: false, fault: true, plan: true });
    expect(await setOwnerKinds("s1", { plan: false })).toEqual({ needs_you: true, order: false, fault: true, plan: false });
    expect(await unlinkOwner("s1")).toBe(true);
    expect((h.row as unknown as Row).tgOwnerChatId).toBeNull();
  });
  it("unlink with onlyChatId keeps a newer link", async () => {
    (h.row as unknown as Row).tgOwnerChatId = "new";
    expect(await unlinkOwner("s1", "old")).toBe(false);
    expect((h.row as unknown as Row).tgOwnerChatId).toBe("new");
  });
  it("never throws when the database does", async () => {
    db.store.findUnique.mockRejectedValue(new Error("down"));
    db.store.updateMany.mockRejectedValueOnce(new Error("down"));
    expect(await ownerAlertState("s1")).toBeNull();
    expect(await setOwnerKinds("s1", { order: false })).toBeNull();
    expect(await unlinkOwner("s1")).toBe(false);
  });
});
