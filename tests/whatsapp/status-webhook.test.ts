import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conversationMessage: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  waMessageStatus: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));

import { messageStates, nextStatus, recordReaction, recordStatus } from "@/lib/whatsapp/status";
import { parseWaPayload } from "@/lib/whatsapp/webhook";

const wrap = (value: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN1" }, ...value } }] }] });

describe("parsing statuses and reactions (G-66, G-67)", () => {
  it("reads sent / delivered / read / failed with the error and the pricing", () => {
    const ev = parseWaPayload(
      wrap({
        statuses: [
          { id: "wamid.1", status: "delivered", timestamp: "1780000000", recipient_id: "9647701112222", pricing: { billable: true, category: "service" } },
          { id: "wamid.2", status: "failed", timestamp: "1780000001", errors: [{ code: 131047, title: "Re-engagement message", message: "more than 24 hours" }] },
          { id: "wamid.3", status: "weird" },
        ],
      }),
    );
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ kind: "status", messageId: "wamid.1", status: "delivered", billable: true, pricingCategory: "service", errorCode: null });
    expect(ev[1]).toMatchObject({ kind: "status", messageId: "wamid.2", status: "failed", errorCode: 131047, errorText: "Re-engagement message" });
  });

  it("a reaction is its own event, never a message (no window, no opt-in, no answer)", () => {
    const ev = parseWaPayload(wrap({ contacts: [{ wa_id: "9647701112222" }], messages: [{ id: "wamid.R", from: "9647701112222", type: "reaction", timestamp: "1780000000", reaction: { message_id: "wamid.OURS", emoji: "👍" } }] }));
    expect(ev).toEqual([{ kind: "reaction", phoneNumberId: "PN1", messageId: "wamid.OURS", emoji: "👍", at: 1780000000000 }]);
    // taking the reaction away: no emoji
    const removed = parseWaPayload(wrap({ messages: [{ id: "wamid.R2", from: "9647701112222", type: "reaction", reaction: { message_id: "wamid.OURS" } }] }));
    expect(removed[0]).toMatchObject({ kind: "reaction", emoji: null });
  });

  it("an inbound location keeps its coordinates, name and address as the buyer's words", () => {
    const ev = parseWaPayload(wrap({ messages: [{ id: "wamid.L", from: "9647701112222", type: "location", location: { latitude: 36.19112, longitude: 44.00923, name: "Home", address: "Erbil, 60m street" } }] }));
    expect(ev[0]).toMatchObject({ kind: "message", text: "[location] 36.191120,44.009230 Home, Erbil, 60m street" });
  });

  it("a location without usable coordinates stays a bare token", () => {
    const ev = parseWaPayload(wrap({ messages: [{ id: "wamid.L", from: "9647701112222", type: "location", location: { latitude: 400, longitude: 1 } }] }));
    expect(ev[0]).toMatchObject({ kind: "message", text: "[location]" });
  });
});

describe("nextStatus", () => {
  it("never turns read back into sent, and a failure wins", () => {
    expect(nextStatus(null, "sent")).toBe("sent");
    expect(nextStatus("read", "delivered")).toBe("read");
    expect(nextStatus("delivered", "read")).toBe("read");
    expect(nextStatus("sent", "failed")).toBe("failed");
    expect(nextStatus("failed", "sent")).toBe("failed");
  });
});

describe("recordStatus / recordReaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.conversationMessage.findFirst.mockResolvedValue({ id: "row1" });
    h.waMessageStatus.findUnique.mockResolvedValue(null);
    h.waMessageStatus.upsert.mockResolvedValue({});
    h.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
  });
  const ev = { kind: "status" as const, phoneNumberId: "PN1", messageId: "wamid.1", status: "delivered" as const, at: 1780000000000, errorCode: null, errorText: null, billable: true, pricingCategory: "utility" };

  it("stores a status of OUR message with its cost fields", async () => {
    expect(await recordStatus("S1", ev)).toBe(true);
    expect(h.conversationMessage.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "S1", externalMessageId: "wamid.1", direction: "OUTBOUND" } }));
    const call = h.waMessageStatus.upsert.mock.calls[0][0];
    expect(call.create).toMatchObject({ storeId: "S1", messageId: "wamid.1", status: "delivered", billable: true, pricingCategory: "utility" });
    expect(h.conversationMessage.updateMany).not.toHaveBeenCalled();
  });

  it("ignores a message that is not ours (a buyer's, or from history)", async () => {
    h.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await recordStatus("S1", ev)).toBe(false);
    expect(h.waMessageStatus.upsert).not.toHaveBeenCalled();
  });

  it("a failure keeps its reason and marks the chat row FAILED; a later 'sent' does not undo it", async () => {
    await recordStatus("S1", { ...ev, status: "failed", errorCode: 131026, errorText: "Message undeliverable" });
    expect(h.waMessageStatus.upsert.mock.calls[0][0].create).toMatchObject({ status: "failed", errorCode: 131026, errorText: "Message undeliverable" });
    expect(h.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { storeId: "S1", externalMessageId: "wamid.1", direction: "OUTBOUND" }, data: { status: "FAILED" } });
    h.waMessageStatus.upsert.mockClear();
    h.waMessageStatus.findUnique.mockResolvedValue({ status: "failed" });
    await recordStatus("S1", { ...ev, status: "delivered" });
    expect(h.waMessageStatus.upsert.mock.calls[0][0].update.status).toBe("failed");
  });

  it("a missing table never breaks the webhook", async () => {
    h.waMessageStatus.findUnique.mockRejectedValue(new Error('relation "WaMessageStatus" does not exist'));
    expect(await recordStatus("S1", ev)).toBe(false);
    expect(await recordReaction("S1", { kind: "reaction", phoneNumberId: "PN1", messageId: "wamid.1", emoji: "👍", at: null })).toBe(true);
    h.waMessageStatus.upsert.mockRejectedValue(new Error("no table"));
    expect(await recordReaction("S1", { kind: "reaction", phoneNumberId: "PN1", messageId: "wamid.1", emoji: "👍", at: null })).toBe(false);
  });

  it("stores a reaction and removes it", async () => {
    await recordReaction("S1", { kind: "reaction", phoneNumberId: "PN1", messageId: "wamid.1", emoji: "❤️", at: 1780000000000 });
    expect(h.waMessageStatus.upsert.mock.calls[0][0].update).toMatchObject({ reaction: "❤️" });
    await recordReaction("S1", { kind: "reaction", phoneNumberId: "PN1", messageId: "wamid.1", emoji: null, at: null });
    expect(h.waMessageStatus.upsert.mock.calls[1][0].update).toEqual({ reaction: null, reactionAt: null });
  });
});

describe("messageStates", () => {
  const rows = [
    { externalMessageId: "wamid.1", content: "hello", createdAt: new Date("2026-12-06T10:00:00Z"), status: "SENT" },
    { externalMessageId: "wamid.2", content: "[image]", createdAt: new Date("2026-12-06T09:00:00Z"), status: "FAILED" },
  ];
  beforeEach(() => {
    vi.clearAllMocks();
    h.conversationMessage.findMany.mockResolvedValue(rows);
  });

  it("joins the reports: read, billed, reaction, and a failure with its reason", async () => {
    h.waMessageStatus.findMany.mockResolvedValue([
      { messageId: "wamid.1", status: "read", errorCode: null, errorText: null, billable: false, pricingCategory: "service", reaction: "👍" },
      { messageId: "wamid.2", status: "failed", errorCode: 131047, errorText: "Re-engagement message", billable: null, pricingCategory: null, reaction: null },
    ]);
    const r = await messageStates("S1", { to: "9647701112222" });
    expect(r.active).toBe(true);
    expect(r.items[0]).toMatchObject({ messageId: "wamid.1", status: "read", billable: false, pricingCategory: "service", reaction: "👍" });
    expect(r.items[1]).toMatchObject({ status: "failed", error: "131047 Re-engagement message" });
  });

  it("without a buyer it lists only the failures", async () => {
    h.waMessageStatus.findMany.mockResolvedValue([]);
    const r = await messageStates("S1");
    expect(r.items.map((i) => i.messageId)).toEqual(["wamid.2"]);
    expect(r.items[0].status).toBe("failed");
  });

  it("when the table is missing it says tracking is not active and shows sent", async () => {
    h.waMessageStatus.findMany.mockRejectedValue(new Error("relation does not exist"));
    const r = await messageStates("S1", { to: "9647701112222" });
    expect(r.active).toBe(false);
    expect(r.items[0].status).toBe("sent");
  });
});
