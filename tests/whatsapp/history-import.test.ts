import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  createMany: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  count: vi.fn(),
  cDeleteMany: vi.fn(),
  cUpsert: vi.fn(),
  cFindMany: vi.fn(),
  cCount: vi.fn(),
  tx: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    conversationMessage: { createMany: h.createMany, create: h.create, deleteMany: h.deleteMany, updateMany: h.updateMany, findMany: h.findMany, findFirst: h.findFirst, count: h.count },
    waContact: { deleteMany: h.cDeleteMany, upsert: h.cUpsert, findMany: h.cFindMany, count: h.cCount },
    $transaction: h.tx,
    outboxJob: { updateMany: vi.fn() },
    order: { updateMany: vi.fn() },
    threadPause: { findFirst: vi.fn() },
    store: { findUnique: vi.fn() },
  },
}));

import { applyContacts, importHistory, listWaContacts, recordEcho } from "@/lib/whatsapp/history-import";
import { isStopWord, parseWaPayload, type WaEvent } from "@/lib/whatsapp/webhook";

const BIZ = "9647500000000";
const BUYER = "9647701112222";
const payload = (field: string, value: object) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA1", changes: [{ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: BIZ, phone_number_id: "PN1" }, ...value } }] }],
});
const history = (threads: object[], metadata: object = { phase: 0, chunk_order: 1, progress: 55 }) => payload("history", { history: [{ metadata, threads }] });

describe("history webhook", () => {
  it("reads both sides of a chat with their own time and keeps the sender straight", () => {
    const evs = parseWaPayload(
      history([
        {
          id: BUYER,
          context: { wa_id: BUYER, username: "aram" },
          messages: [
            { from: BUYER, id: "h1", timestamp: "1700000000", type: "text", text: { body: "نرخی چەندە؟" } },
            { from: BIZ, to: BUYER, id: "h2", timestamp: "1700000100", type: "text", text: { body: "٢٥ هەزار" } },
          ],
        },
      ]),
    );
    expect(evs).toHaveLength(1);
    const ev = evs[0] as Extract<WaEvent, { kind: "history" }>;
    expect(ev).toMatchObject({ kind: "history", phoneNumberId: "PN1", phase: 0, chunk: 1, progress: 55, declined: false, skipped: 0 });
    expect(ev.threads[0]).toMatchObject({ phone: BUYER, userId: null, username: "aram" });
    expect(ev.threads[0].messages).toEqual([
      { id: "h1", at: 1_700_000_000_000, fromBusiness: false, text: "نرخی چەندە؟" },
      { id: "h2", at: 1_700_000_100_000, fromBusiness: true, text: "٢٥ هەزار" },
    ]);
  });

  it("tells the sides apart without a `to`: the business's own number, or a BSUID sender", () => {
    const ev = parseWaPayload(
      history([
        {
          context: { user_id: "IQ.abc123" },
          messages: [
            { from: BIZ, id: "a", timestamp: "1700000000", type: "text", text: { body: "from shop" } },
            { from: "", from_user_id: "IQ.abc123", id: "b", timestamp: "1700000001", type: "text", text: { body: "from buyer" } },
          ],
        },
      ]),
    )[0] as Extract<WaEvent, { kind: "history" }>;
    expect(ev.threads[0].userId).toBe("IQ.abc123");
    expect(ev.threads[0].messages.map((m) => m.fromBusiness)).toEqual([true, false]);
  });

  it("leaves out a message whose sender is unclear (it must never look like a buyer opt-in) and media placeholders", () => {
    const ev = parseWaPayload(
      history([
        {
          context: { wa_id: BUYER },
          messages: [
            { from: "9647999999999", id: "x", timestamp: "1700000000", type: "text", text: { body: "who?" } },
            { from: BUYER, id: "y", timestamp: "1700000000", type: "media_placeholder" },
            { from: BUYER, id: "z", timestamp: "1700000000", type: "text", text: { body: "ok" } },
          ],
        },
      ]),
    )[0] as Extract<WaEvent, { kind: "history" }>;
    expect(ev.threads[0].messages.map((m) => m.id)).toEqual(["z"]);
    expect(ev.skipped).toBe(2);
  });

  it("reports a business that declined to share its history", () => {
    const ev = parseWaPayload(payload("history", { history: [{ errors: [{ code: 2593109, title: "declined" }] }] }))[0] as Extract<WaEvent, { kind: "history" }>;
    expect(ev).toMatchObject({ kind: "history", declined: true, threads: [] });
  });
});

describe("smb_app_state_sync webhook", () => {
  it("reads contacts added and removed, keyed on phone or BSUID", () => {
    const ev = parseWaPayload(
      payload("smb_app_state_sync", {
        state_sync: [
          { type: "contact", action: "add", contact: { full_name: "Aram Karim", first_name: "Aram", phone_number: "+964 770 111 2222" }, metadata: { timestamp: "1" } },
          { type: "contact", action: "remove", contact: { user_id: "IQ.zzz" }, metadata: { timestamp: "2" } },
          { type: "contact", action: "add", contact: { full_name: "No id" } },
        ],
      }),
    );
    expect(ev).toEqual([
      {
        kind: "contacts",
        phoneNumberId: "PN1",
        items: [
          { action: "add", name: "Aram Karim", phone: "9647701112222", userId: null, username: null },
          { action: "remove", name: null, phone: null, userId: "IQ.zzz", username: null },
        ],
      },
    ]);
  });
});

describe("smb_message_echoes webhook", () => {
  it("keeps the old pause event and adds what was said", () => {
    const evs = parseWaPayload(payload("smb_message_echoes", { message_echoes: [{ from: BIZ, to: BUYER, id: "e1", timestamp: "1700000000", type: "text", text: { body: "yes, in stock" } }] }));
    expect(evs).toEqual([
      { kind: "echo", phoneNumberId: "PN1", to: BUYER },
      { kind: "echoed", phoneNumberId: "PN1", to: BUYER, toUserId: null, username: null, messageId: "e1", at: 1_700_000_000_000, change: { op: "add", text: "yes, in stock" } },
    ]);
  });

  it("finds a buyer shown only by BSUID, and keeps an echoed picture's id", () => {
    const evs = parseWaPayload(
      payload("smb_message_echoes", {
        contacts: [{ user_id: "IQ.abc", profile: { username: "aram" } }],
        message_echoes: [{ from: BIZ, id: "e2", timestamp: "1700000000", type: "image", image: { id: "M1", mime_type: "image/jpeg", caption: "red" } }],
      }),
    );
    expect(evs[0]).toEqual({ kind: "echo", phoneNumberId: "PN1", to: null, toUserId: "IQ.abc" });
    expect(evs[1]).toMatchObject({ kind: "echoed", toUserId: "IQ.abc", username: "aram", change: { op: "add", text: "[image] red", media: { type: "image", id: "M1" } } });
  });

  it("reads a revoke and an edit", () => {
    const evs = parseWaPayload(
      payload("smb_message_echoes", {
        message_echoes: [
          { from: BIZ, to: BUYER, id: "e3", timestamp: "1700000000", type: "revoke", revoke: { original_message_id: "e1" } },
          { from: BIZ, to: BUYER, id: "e4", timestamp: "1700000000", type: "edit", edit: { original_message_id: "e1", message: { type: "text", text: { body: "fixed" } } } },
        ],
      }),
    );
    const changes = evs.flatMap((e) => (e.kind === "echoed" ? [e.change] : []));
    expect(changes).toEqual([
      { op: "revoke", originalId: "e1" },
      { op: "edit", originalId: "e1", text: "fixed" },
    ]);
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  h.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({ count: data.length }));
  h.findFirst.mockResolvedValue(null);
  h.tx.mockImplementation(async (ops: unknown[]) => ops);
  h.cUpsert.mockImplementation((a: unknown) => a);
  h.cDeleteMany.mockResolvedValue({ count: 1 });
});

describe("importHistory", () => {
  it("stores the buyer's lines settled (never answered) and the shop's lines as sent, with their own time", async () => {
    const r = await importHistory("S1", {
      kind: "history",
      phoneNumberId: "PN1",
      phase: 0,
      chunk: 1,
      progress: 100,
      declined: false,
      skipped: 0,
      threads: [
        {
          phone: BUYER,
          userId: null,
          username: null,
          messages: [
            { id: "h1", at: 1_700_000_000_000, fromBusiness: false, text: "STOP" },
            { id: "h2", at: 1_700_000_100_000, fromBusiness: true, text: "ok" },
          ],
        },
      ],
    });
    expect(r).toEqual({ threads: 1, messages: 2, declined: false, done: true });
    const call = h.createMany.mock.calls[0][0];
    expect(call.skipDuplicates).toBe(true);
    const [inbound, outbound] = call.data;
    expect(inbound).toMatchObject({ direction: "INBOUND", status: "RECEIVED", outcome: "SKIPPED", authorId: BUYER, reasoning: "wa-history", createdAt: new Date(1_700_000_000_000) });
    expect(outbound).toMatchObject({ direction: "OUTBOUND", status: "SENT", authorId: BUYER, reasoning: "wa-history" });
    expect(outbound.outcome).toBeUndefined();
    // The existing STOP rule reads these stored rows as they are: the buyer's old STOP is still a STOP.
    expect(isStopWord(inbound.content)).toBe(true);
  });
});

describe("recordEcho", () => {
  const ev = (change: Extract<WaEvent, { kind: "echoed" }>["change"]): Extract<WaEvent, { kind: "echoed" }> => ({ kind: "echoed", phoneNumberId: "PN1", to: BUYER, toUserId: null, username: null, messageId: "e1", at: 1_700_000_000_000, change });

  it("shows a reply typed on the phone as an outgoing line of that chat", async () => {
    h.create.mockResolvedValue({ id: "row1" });
    expect(await recordEcho("S1", ev({ op: "add", text: "hi" }))).toBe("row1");
    expect(h.create.mock.calls[0][0].data).toMatchObject({ direction: "OUTBOUND", status: "SENT", content: "hi", authorId: BUYER, externalMessageId: "e1", reasoning: "wa-echo" });
  });

  it("ignores a repeat delivery", async () => {
    h.create.mockRejectedValue({ code: "P2002" });
    expect(await recordEcho("S1", ev({ op: "add", text: "hi" }))).toBeNull();
  });

  it("removes a deleted message and rewrites an edited one, only among the shop's own lines", async () => {
    await recordEcho("S1", ev({ op: "revoke", originalId: "e0" }));
    expect(h.deleteMany.mock.calls[0][0].where).toMatchObject({ storeId: "S1", direction: "OUTBOUND", externalMessageId: "e0" });
    await recordEcho("S1", ev({ op: "edit", originalId: "e0", text: "new" }));
    expect(h.updateMany.mock.calls[0][0]).toMatchObject({ where: { storeId: "S1", direction: "OUTBOUND", externalMessageId: "e0" }, data: { content: "new" } });
  });
});

describe("contacts", () => {
  it("adds, and removes, and never touches a message", async () => {
    const r = await applyContacts("S1", {
      kind: "contacts",
      phoneNumberId: "PN1",
      items: [
        { action: "add", name: "Aram", phone: BUYER, userId: null, username: null },
        { action: "remove", name: null, phone: "9647700000000", userId: null, username: null },
      ],
    });
    expect(r).toEqual({ added: 1, removed: 1 });
    expect(h.cDeleteMany.mock.calls[0][0].where).toEqual({ storeId: "S1", contactKey: { in: ["9647700000000"] } });
    expect(h.cUpsert.mock.calls[0][0]).toMatchObject({ where: { storeId_contactKey: { storeId: "S1", contactKey: BUYER } }, create: { name: "Aram", phone: BUYER } });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.createMany).not.toHaveBeenCalled();
  });

  it("lists a contact as opted in only when they wrote to the shop", async () => {
    h.cCount.mockResolvedValue(2);
    h.cFindMany.mockResolvedValue([
      { contactKey: BUYER, name: "Aram", phone: BUYER, username: null },
      { contactKey: "9647703334444", name: "Bako", phone: "9647703334444", username: null },
    ]);
    h.findMany.mockResolvedValue([{ authorId: BUYER }]);
    const r = await listWaContacts("S1");
    expect(r.contacts.map((c) => [c.name, c.wroteToShop])).toEqual([
      ["Aram", true],
      ["Bako", false],
    ]);
    // Only an INBOUND message counts as the buyer writing first.
    expect(h.findMany.mock.calls[0][0].where).toMatchObject({ direction: "INBOUND", platform: "WHATSAPP" });
  });
});
