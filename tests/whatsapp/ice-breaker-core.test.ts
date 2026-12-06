import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  auditLog: { create: vi.fn() },
  accountFor: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));

import { iceBreakersOf, saveIceBreakers } from "@/lib/whatsapp/ice-breaker-core";

const STORE = { tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1" };
const ACC = { accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.accountFor.mockResolvedValue(ACC);
  h.auditLog.create.mockResolvedValue({});
  fetchMock = vi.fn(async () => json({ success: true }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("iceBreakersOf", () => {
  it("is not connected when no store holds a WhatsApp number", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await iceBreakersOf("T1")).toEqual({ ok: false, reason: "not_connected" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads the saved list from WhatsApp", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ id: "PN1", conversational_automation: { prompts: ["Price?"], commands: [{ command_name: "price", command_description: "Ask the price" }] } }),
    );
    expect(await iceBreakersOf("T1")).toEqual({ ok: true, value: { prompts: ["Price?"], commands: [{ name: "price", hint: "Ask the price" }] } });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/PN1?fields=conversational_automation");
  });

  it("returns WhatsApp's refusal when it cannot read the list", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 100, message: "Unsupported" } }, 400));
    const r = await iceBreakersOf("T1");
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ reason: "failed" });
  });
});

describe("saveIceBreakers", () => {
  it("refuses an invalid list before calling WhatsApp", async () => {
    expect(await saveIceBreakers("T1", { prompts: ["1", "2", "3", "4", "5"] })).toEqual({ ok: false, reason: "too_many_prompts" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.auditLog.create).not.toHaveBeenCalled();
  });

  it("posts the cleaned list to the number and logs the change", async () => {
    const r = await saveIceBreakers("T1", { prompts: [" Price? ", ""], commands: [{ name: "/Delivery", hint: "Delivery days" }] });
    expect(r).toEqual({ ok: true, value: { prompts: ["Price?"], commands: [{ name: "delivery", hint: "Delivery days" }] } });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/PN1/conversational_automation");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      prompts: ["Price?"],
      commands: [{ command_name: "delivery", command_description: "Delivery days" }],
    });
    expect(h.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tenantId: "T1", action: "app.whatsapp_ice_breakers", metadata: { prompts: 1, commands: 1 } }),
    });
  });

  it("can clear both lists with empty arrays", async () => {
    expect(await saveIceBreakers("T1", { prompts: [], commands: [] })).toMatchObject({ ok: true });
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ prompts: [], commands: [] });
  });

  it("does not log when WhatsApp refuses the save", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 100, message: "Invalid" } }, 400));
    const r = await saveIceBreakers("T1", { prompts: ["Price?"] });
    expect(r).toMatchObject({ ok: false, reason: "failed" });
    expect(h.auditLog.create).not.toHaveBeenCalled();
  });

  it("is not connected when there is no WhatsApp account", async () => {
    h.accountFor.mockResolvedValue(null);
    expect(await saveIceBreakers("T1", { prompts: ["Price?"] })).toEqual({ ok: false, reason: "not_connected" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
