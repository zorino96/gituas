import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit D5: outside Iraq a local number is never given 964.

const db = vi.hoisted(() => ({ tenant: { update: vi.fn() }, auditLog: { create: vi.fn() }, order: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() }, product: { findFirst: vi.fn() } }));
const ws = vi.hoisted(() => ({ current: { id: "t1", role: "OWNER", kind: "MERCHANT", region: "outside" as string | null } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ws.current }));
vi.mock("@/lib/orders/notice", () => ({ noticeOrderStatusChange: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en", inMcpFlowRequest: async () => false };
});

import { saveWhatsAppAction } from "@/app/app/actions";
import { saveOrderAction } from "@/app/app/orders/actions";
import { normalizePhone } from "@/lib/merchant/phone";
import { en } from "@/lib/i18n/en";

describe("normalizePhone outside Iraq", () => {
  it("refuses a local number for a shop, and accepts one with a country code", () => {
    for (const local of ["07911 123456", "555-123-4567", "(212) 555-0199", "7501234567"]) expect(normalizePhone(local, { outside: true }).ok).toBe(false);
    expect(normalizePhone("+1 (212) 555-0199", { outside: true })).toEqual({ ok: true, digits: "12125550199" });
    expect(normalizePhone("0044 7911 123456", { outside: true })).toEqual({ ok: true, digits: "447911123456" });
  });

  it("keeps a buyer's local number as written, never with 964", () => {
    expect(normalizePhone("07911 123456", { outside: true, buyer: true })).toEqual({ ok: true, digits: "07911 123456" });
    // Bare digits get one space, so that they are not later read as international.
    expect(normalizePhone("5551234567", { outside: true, buyer: true })).toEqual({ ok: true, digits: "555 1234567" });
    expect(normalizePhone("12345", { outside: true, buyer: true }).ok).toBe(false);
  });

  it("leaves Iraq as it was", () => {
    expect(normalizePhone("07911 123456")).toEqual({ ok: true, digits: "9647911123456" });
    expect(normalizePhone("0750 123 4567", { outside: false })).toEqual({ ok: true, digits: "9647501234567" });
  });
});

describe("where numbers are saved", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ws.current.region = "outside";
    db.order.create.mockResolvedValue({ id: "o1" });
  });

  it("the shop's WhatsApp number needs a country code outside Iraq", async () => {
    expect(await saveWhatsAppAction("07911 123456")).toEqual({ ok: false, error: en.actions.settings.badWhatsappOutside });
    expect(db.tenant.update).not.toHaveBeenCalled();
    ws.current.region = "iraq";
    expect(await saveWhatsAppAction("0750 123 4567")).toMatchObject({ ok: true, digits: "9647501234567" });
  });

  it("an order keeps a foreign buyer's local number", async () => {
    const order = { customerName: "Sam", phone: "07911 123456", price: "", deliveryFee: "", currency: "USD" };
    expect(await saveOrderAction(null, order as never)).toMatchObject({ ok: true });
    expect(db.order.create.mock.calls[0][0].data.phone).toBe("07911 123456");
    ws.current.region = null;
    await saveOrderAction(null, order as never);
    expect(db.order.create.mock.calls[1][0].data.phone).toBe("9647911123456");
  });

  it("an unchanged local number stays local when the edit form sends it back with +", async () => {
    for (const was of ["07911 123456", "555 1234567"]) {
      db.order.findFirst.mockResolvedValue({ id: "o1", status: "NEW", phone: was });
      expect(await saveOrderAction("o1", { customerName: "Sam", phone: `+${was}`, price: "", deliveryFee: "", currency: "USD", status: "NEW" } as never)).toMatchObject({ ok: true });
      expect(db.order.update.mock.calls.at(-1)![0].data.phone).toBe(was);
    }
  });
});
