import { beforeEach, describe, expect, it, vi } from "vitest";

const dbm = vi.hoisted(() => ({
  conversationMessage: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  outboxJob: { updateMany: vi.fn() },
  order: { updateMany: vi.fn() },
  threadPause: { findFirst: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  store: { findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbm }));

import { sendWa, requestContactInfo } from "@/lib/whatsapp/cloud";
import { applyIdentityChange, resolveThreadKey } from "@/lib/whatsapp/identity";
import { isBsuid, recipientField } from "@/lib/whatsapp/ids";
import { parseWaPayload } from "@/lib/whatsapp/webhook";

const payload = (value: object) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "W", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "PN1" }, ...value } }] }],
});
const U = "US.13491208655302741918";

beforeEach(() => {
  vi.clearAllMocks();
  dbm.conversationMessage.updateMany.mockResolvedValue({ count: 1 });
  dbm.store.findUnique.mockResolvedValue({ tenantId: "T1" });
});

describe("ids", () => {
  it("tells a BSUID from phone digits", () => {
    expect(isBsuid(U)).toBe(true);
    expect(isBsuid("US.ENT.11815799212886844830")).toBe(true);
    expect(isBsuid("9647701112222")).toBe(false);
    expect(recipientField(U)).toEqual({ recipient: U });
    expect(recipientField("9647701112222")).toEqual({ to: "9647701112222" });
  });
});

describe("parseWaPayload with BSUIDs", () => {
  it("keeps a message that has no wa_id/from, with its username", () => {
    const evs = parseWaPayload(
      payload({
        contacts: [{ profile: { name: "Sheena", username: "sheena" }, user_id: U }],
        messages: [{ from_user_id: U, id: "wamid.1", type: "text", text: { body: "نرخی چەندە؟" } }],
      }),
    );
    expect(evs).toEqual([{ kind: "message", phoneNumberId: "PN1", messageId: "wamid.1", from: null, userId: U, username: "sheena", name: "Sheena", text: "نرخی چەندە؟", audioId: null }]);
  });

  it("carries both the phone and the BSUID when both are sent", () => {
    const [e] = parseWaPayload(payload({ contacts: [{ wa_id: "9647701112222", user_id: U, profile: { name: "A" } }], messages: [{ from: "9647701112222", from_user_id: U, id: "m", type: "text", text: { body: "hi" } }] }));
    expect(e).toMatchObject({ from: "9647701112222", userId: U, name: "A" });
  });

  it("still drops a message with neither", () => {
    expect(parseWaPayload(payload({ messages: [{ id: "m", type: "text", text: { body: "hi" } }] }))).toEqual([]);
  });

  it("reads user_changed_number and user_changed_user_id as identity events", () => {
    const evs = parseWaPayload(
      payload({
        messages: [
          { from: "9647709998888", id: "a", type: "system", system: { type: "user_changed_number", wa_id: "9647709998888", user_id: "US.NEW", previous_user_id: "US.OLD" } },
          { id: "b", type: "system", system: { type: "user_changed_user_id", user_id: "US.N2", previous_user_id: "US.O2" } },
        ],
      }),
    );
    expect(evs).toEqual([
      { kind: "identity", phoneNumberId: "PN1", userId: "US.NEW", previousUserId: "US.OLD", waId: "9647709998888" },
      { kind: "identity", phoneNumberId: "PN1", userId: "US.N2", previousUserId: "US.O2", waId: null },
    ]);
  });

  it("puts a shared contact-request phone into the text", () => {
    const [e] = parseWaPayload(payload({ messages: [{ from_user_id: U, id: "c", type: "contacts", contacts: [{ origin: "contact_request", phones: [{ phone: "+964 770 111 2222", wa_id: "9647701112222" }] }] }] }));
    expect(e).toMatchObject({ kind: "message", text: "[contacts] +9647701112222" });
  });
});

describe("resolveThreadKey", () => {
  it("keeps a phone thread keyed on the phone", async () => {
    expect(await resolveThreadKey("S", { phone: "9647701112222", userId: null })).toBe("9647701112222");
    expect(dbm.conversationMessage.updateMany).not.toHaveBeenCalled();
  });

  it("joins a BSUID-keyed thread to the phone once the phone shows up", async () => {
    expect(await resolveThreadKey("S", { phone: "9647701112222", userId: U })).toBe("9647701112222");
    expect(dbm.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { storeId: "S", platform: "WHATSAPP", authorId: { in: [U] } }, data: { authorId: "9647701112222" } });
  });

  it("creates a thread for a BSUID-only buyer (never drops the message)", async () => {
    dbm.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await resolveThreadKey("S", { phone: null, userId: U })).toBe(U);
  });

  it("finds the phone thread of a BSUID-only message", async () => {
    dbm.conversationMessage.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ authorId: "9647701112222" });
    expect(await resolveThreadKey("S", { phone: null, userId: U })).toBe("9647701112222");
  });

  it("returns null with neither id", async () => {
    expect(await resolveThreadKey("S", { phone: null, userId: null })).toBeNull();
  });
});

describe("applyIdentityChange", () => {
  it("moves the old thread to the new phone and the new BSUID", async () => {
    dbm.conversationMessage.findMany.mockResolvedValue([{ authorId: "9647701112222" }]);
    dbm.threadPause.findFirst.mockResolvedValue({ id: "p" });
    await applyIdentityChange("S", { userId: "US.NEW", previousUserId: "US.OLD", waId: "9647709998888" });
    expect(dbm.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { storeId: "S", platform: "WHATSAPP", authorId: { in: ["9647701112222"] } }, data: { authorId: "9647709998888" } });
    expect(dbm.threadPause.upsert).toHaveBeenCalled();
    expect(dbm.threadPause.deleteMany).toHaveBeenCalledWith({ where: { tenantId: "T1", platform: "WHATSAPP", threadKey: { in: ["9647701112222"] } } });
    expect(dbm.conversationMessage.updateMany).toHaveBeenLastCalledWith({ where: { storeId: "S", platform: "WHATSAPP", externalThreadId: "US.OLD" }, data: { externalThreadId: "US.NEW" } });
  });

  it("keeps a phone thread keyed on the phone when only the BSUID changes", async () => {
    dbm.conversationMessage.findMany.mockResolvedValue([{ authorId: "9647701112222" }]);
    await applyIdentityChange("S", { userId: "US.N2", previousUserId: "US.O2", waId: null });
    expect(dbm.conversationMessage.updateMany).toHaveBeenCalledTimes(1);
    expect(dbm.conversationMessage.updateMany).toHaveBeenCalledWith({ where: { storeId: "S", platform: "WHATSAPP", externalThreadId: "US.O2" }, data: { externalThreadId: "US.N2" } });
  });

  it("rekeys a BSUID thread to the new BSUID", async () => {
    dbm.conversationMessage.findMany.mockResolvedValue([{ authorId: "US.O2" }]);
    await applyIdentityChange("S", { userId: "US.N2", previousUserId: "US.O2", waId: null });
    expect(dbm.conversationMessage.updateMany).toHaveBeenNthCalledWith(1, { where: { storeId: "S", platform: "WHATSAPP", authorId: { in: ["US.O2"] } }, data: { authorId: "US.N2" } });
  });
});

describe("sending", () => {
  const sent = () => JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string);
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "w" }], contacts: [{ input: U, user_id: U }] }), { status: 200 })));
  });

  it("addresses a BSUID with `recipient`, never `to`", async () => {
    const r = await sendWa("PN1", "tok", U, { type: "text", text: { body: "hi" } });
    expect(sent()).toMatchObject({ recipient: U, messaging_product: "whatsapp" });
    expect(sent().to).toBeUndefined();
    expect(r).toEqual({ ok: true, id: "w", recipientId: U });
  });

  it("addresses a phone number with `to` as before", async () => {
    await sendWa("PN1", "tok", "9647701112222", { type: "text", text: { body: "hi" } });
    expect(sent()).toMatchObject({ to: "9647701112222" });
    expect(sent().recipient).toBeUndefined();
  });

  it("asks for contact info with the interactive request_contact_info message", async () => {
    await requestContactInfo("PN1", "tok", U, "share please");
    expect(sent()).toMatchObject({ recipient: U, type: "interactive", interactive: { type: "request_contact_info", body: { text: "share please" }, action: { name: "request_contact_info" } } });
  });
});
