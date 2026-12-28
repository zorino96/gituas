import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Which first screen /app opens: "Your AI app" only for a shop that never used the chat, the bot, products or orders. Every other
// workspace, the demo, the reviewers' and an address with anything after it keep what they had. And the one quiet card.

const db = vi.hoisted(() => ({
  tenant: { findUnique: vi.fn() },
  chatThread: { findFirst: vi.fn() },
  order: { findFirst: vi.fn() },
  store: { findMany: vi.fn() },
  product: { findFirst: vi.fn() },
  auditLog: { findFirst: vi.fn() },
  conversationMessage: { findFirst: vi.fn() },
  shopRule: { findFirst: vi.fn() },
  mcpGrant: { findFirst: vi.fn() },
  mcpApiKey: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
const jar = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (jar.value ? { value: jar.value } : undefined) }) }));
const notices = vi.hoisted(() => ({ renew: [] as unknown[], room: null as unknown, trial: null as unknown }));
vi.mock("@/app/app/ai-room-banner", () => ({ renewalItems: async () => notices.renew, aiRoomNote: async () => notices.room }));
vi.mock("@/lib/billing/reminders", () => ({ noticesFor: (items: unknown[]) => items }));
vi.mock("@/app/app/trial-note", () => ({ trialView: async () => notices.trial }));
vi.mock("@/app/app/ai-app-note", () => ({ AiAppNote: () => null }));

import { aiAppNoteFor } from "@/app/app/ai-app-note-server";
import { addDismissed, aiAppNoteKey, dismissMaxAge, parseDismissed } from "@/lib/billing/renew-dismiss";
import { AI_APP_FIRST_FROM, landsOnAiApp, opensOnAiApp } from "@/lib/workspace/ai-app-landing";

const shop = { id: "t1", kind: "MERCHANT", role: "OWNER" as const };
const newTenant = { unlimited: false, createdAt: AI_APP_FIRST_FROM };
const presentTenant = { unlimited: false, createdAt: new Date(AI_APP_FIRST_FROM.getTime() - 1) };
const store = (over: Record<string, unknown> = {}) => ({ id: "s1", automationEnabled: false, aiReplies: false, autoMode: "OFF", videoAutoMode: "OFF", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  for (const t of Object.values(db)) for (const f of Object.values(t)) f.mockResolvedValue(null);
  db.tenant.findUnique.mockResolvedValue(newTenant);
  db.store.findMany.mockResolvedValue([store()]);
  jar.value = "";
  Object.assign(notices, { renew: [], room: null, trial: null });
  process.env.MCP_ENABLED = "1";
});
afterEach(() => {
  delete process.env.MCP_ENABLED;
  delete process.env.MCP_TENANTS;
  delete process.env.INSIGHTS_REVIEW_TENANTS;
  delete process.env.BUSINESS_REVIEW_TENANTS;
});

describe("the first screen", () => {
  it("is Your AI app for a new shop, with or without a connected store", async () => {
    expect(await landsOnAiApp(shop)).toBe(true);
    db.store.findMany.mockResolvedValue([]);
    expect(await landsOnAiApp(shop)).toBe(true);
  });

  it("is never changed for a present shop, used or not, and reads nothing more for it", async () => {
    db.tenant.findUnique.mockResolvedValue(presentTenant);
    expect(await landsOnAiApp(shop)).toBe(false);
    expect(await opensOnAiApp(shop, {})).toBe(false);
    for (const f of [db.chatThread.findFirst, db.order.findFirst, db.store.findMany]) expect(f).not.toHaveBeenCalled();
    // it gets the one quiet card instead
    expect(await aiAppNoteFor(shop)).toEqual({ tenantId: "t1", dismissed: "" });
  });

  it("stays as it was for a new shop that used the chat, an order, a product or the bot", async () => {
    const uses: [string, () => void][] = [
      ["chat", () => db.chatThread.findFirst.mockResolvedValue({ id: "c" })],
      ["order", () => db.order.findFirst.mockResolvedValue({ id: "o" })],
      ["product", () => db.product.findFirst.mockResolvedValue({ id: "p" })],
      ["bot started", () => db.auditLog.findFirst.mockResolvedValue({ id: "a" })],
      ["bot answered", () => db.conversationMessage.findFirst.mockResolvedValue({ id: "m" })],
      ["AI replies", () => db.store.findMany.mockResolvedValue([store({ aiReplies: true })])],
      ["autopilot", () => db.store.findMany.mockResolvedValue([store({ autoMode: "DRAFT" })])],
      ["video autopilot", () => db.store.findMany.mockResolvedValue([store({ videoAutoMode: "PUBLISH" })])],
      ["automatic replies", () => db.store.findMany.mockResolvedValue([store({ automationEnabled: true })])],
    ];
    for (const [name, use] of uses) {
      for (const t of [db.chatThread, db.order, db.product, db.auditLog, db.conversationMessage]) t.findFirst.mockResolvedValue(null);
      db.store.findMany.mockResolvedValue([store()]);
      use();
      expect(await landsOnAiApp(shop), name).toBe(false);
    }
  });

  it("is not changed by a standing rule made from an AI app, which switches automatic replies on", async () => {
    db.shopRule.findFirst.mockResolvedValue({ id: "r" });
    db.store.findMany.mockResolvedValue([store({ automationEnabled: true })]);
    expect(await landsOnAiApp(shop)).toBe(true);
    // the rule's own answers are not the bot's
    expect(db.conversationMessage.findFirst.mock.calls[0][0].where).toMatchObject({ outcome: "AUTO_REPLIED", ruleRuns: { none: {} } });
  });

  it("asks only about this workspace", async () => {
    db.store.findMany.mockResolvedValue([store()]);
    await landsOnAiApp(shop);
    for (const t of [db.chatThread, db.order, db.auditLog, db.shopRule]) expect(t.findFirst.mock.calls[0][0].where.tenantId).toBe("t1");
    expect(db.product.findFirst.mock.calls[0][0].where).toEqual({ storeId: { in: ["s1"] } });
  });

  it("keeps the demo, the reviewers, a creator-less newsroom and a switched-off server as today", async () => {
    db.tenant.findUnique.mockResolvedValue({ ...newTenant, unlimited: true });
    expect(await landsOnAiApp(shop)).toBe(false);
    db.tenant.findUnique.mockResolvedValue(newTenant);
    process.env.INSIGHTS_REVIEW_TENANTS = "x, t1";
    expect(await landsOnAiApp(shop)).toBe(false);
    delete process.env.INSIGHTS_REVIEW_TENANTS;
    process.env.BUSINESS_REVIEW_TENANTS = "t1";
    expect(await landsOnAiApp(shop)).toBe(false);
    delete process.env.BUSINESS_REVIEW_TENANTS;
    expect(await landsOnAiApp({ ...shop, kind: "NEWSROOM" })).toBe(false);
    process.env.MCP_TENANTS = "other";
    expect(await landsOnAiApp(shop)).toBe(false);
    delete process.env.MCP_TENANTS;
    delete process.env.MCP_ENABLED;
    expect(await landsOnAiApp(shop)).toBe(false);
  });

  it("keeps the old screen when something cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.order.findFirst.mockRejectedValue(new Error("down"));
    expect(await landsOnAiApp(shop)).toBe(false);
    vi.restoreAllMocks();
  });

  it("leaves an address with anything after it where it is", async () => {
    expect(await opensOnAiApp(shop, {})).toBe(true);
    for (const q of [{ ui: "classic" }, { connected: "1" }, { error: "x" }, { next: "/app/comments" }]) expect(await opensOnAiApp(shop, q), JSON.stringify(q)).toBe(false);
  });
});

describe("the quiet card about AI apps", () => {
  const used = () => db.order.findFirst.mockResolvedValue({ id: "o" });

  it("shows to a shop that keeps its first screen and has no AI app connected", async () => {
    used();
    expect(await aiAppNoteFor(shop)).toEqual({ tenantId: "t1", dismissed: "" });
  });

  it("does not show to a new shop (it is on the page already), a connected one, staff, the demo or a reviewer", async () => {
    expect(await aiAppNoteFor(shop)).toBeNull();
    used();
    db.mcpGrant.findFirst.mockResolvedValue({ id: "g" });
    expect(await aiAppNoteFor(shop)).toBeNull();
    db.mcpGrant.findFirst.mockResolvedValue(null);
    db.mcpApiKey.findFirst.mockResolvedValue({ id: "k" });
    expect(await aiAppNoteFor(shop)).toBeNull();
    db.mcpApiKey.findFirst.mockResolvedValue(null);
    expect(await aiAppNoteFor({ ...shop, role: "MEMBER" as never })).toBeNull();
    db.tenant.findUnique.mockResolvedValue({ ...newTenant, unlimited: true });
    expect(await aiAppNoteFor(shop)).toBeNull();
    db.tenant.findUnique.mockResolvedValue(newTenant);
    process.env.INSIGHTS_REVIEW_TENANTS = "t1";
    expect(await aiAppNoteFor(shop)).toBeNull();
  });

  it("is never a second card beside a billing notice or the end of the trial", async () => {
    used();
    notices.renew = [{}];
    expect(await aiAppNoteFor(shop)).toBeNull();
    notices.renew = [];
    notices.room = { level: "out" };
    expect(await aiAppNoteFor(shop)).toBeNull();
    notices.room = null;
    notices.trial = { kind: "used" };
    expect(await aiAppNoteFor(shop)).toBeNull();
    notices.trial = { kind: "active" };
    expect(await aiAppNoteFor(shop)).not.toBeNull();
  });

  it("stays closed once closed, for a year, beside the billing notes' own memory", async () => {
    used();
    jar.value = addDismissed("AI..2026-12-21", aiAppNoteKey("t1"));
    expect(await aiAppNoteFor(shop)).toBeNull();
    expect(parseDismissed(jar.value).has("AI..2026-12-21")).toBe(true);
    expect(dismissMaxAge(jar.value)).toBe(365 * 86_400);
    expect(dismissMaxAge("AI..2026-12-21,MCP.t1.2026-12-22")).toBe(10 * 86_400);
  });
});
