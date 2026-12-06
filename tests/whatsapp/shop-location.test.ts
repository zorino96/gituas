import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  pauseThread: vi.fn(),
  accountFor: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, conversationMessage: h.conversationMessage, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));

import { sendWaLocation } from "@/lib/whatsapp/cloud";
import { cleanShopPlace, parseShopPin, shopLocationBody } from "@/lib/whatsapp/shop-location";
import { sendShopLocation, setShopPin, shopPinOf } from "@/lib/whatsapp/shop-location-send";

const NOW = Date.UTC(2026, 11, 6, 12);
const HOUR = 3_600_000;
const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1", shopLat: 36.19, shopLng: 44.01, shopPlace: "Shop" };
const BUYER = "9647701112222";

function fetchOk() {
  return vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.L1" }], contacts: [{ wa_id: BUYER }] }), { status: 200 }));
}

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.store.update.mockResolvedValue({});
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" });
  h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - HOUR), content: "where is the shop" });
  h.conversationMessage.create.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.pauseThread.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("parseShopPin", () => {
  it("reads coordinates typed with a comma or a space", () => {
    expect(parseShopPin("36.19, 44.01")).toEqual({ lat: 36.19, lng: 44.01 });
    expect(parseShopPin("36.19 44.01")).toEqual({ lat: 36.19, lng: 44.01 });
    expect(parseShopPin("  -33.8,151.2 ")).toEqual({ lat: -33.8, lng: 151.2 });
  });

  it("reads a Google Maps place link (the !3d/!4d place, not the map view)", () => {
    expect(parseShopPin("https://www.google.com/maps/place/Shop/data=!4m6!3m5!1s0x0:0x0!8m2!3d36.2001!4d44.0101")).toEqual({ lat: 36.2001, lng: 44.0101 });
  });

  it("reads the @lat,lng view of a Google Maps link", () => {
    expect(parseShopPin("https://www.google.com/maps/@36.1911,44.0092,17z")).toEqual({ lat: 36.1911, lng: 44.0092 });
  });

  it("reads q= and ll= query values, also percent-encoded", () => {
    expect(parseShopPin("https://maps.google.com/?q=36.19%2C44.01")).toEqual({ lat: 36.19, lng: 44.01 });
    expect(parseShopPin("https://maps.google.com/?ll=36.19,44.01&z=12")).toEqual({ lat: 36.19, lng: 44.01 });
  });

  it("refuses empty text, short links without coordinates, and out-of-range numbers", () => {
    expect(parseShopPin("")).toBeNull();
    expect(parseShopPin("   ")).toBeNull();
    expect(parseShopPin("where is the shop")).toBeNull();
    expect(parseShopPin("https://maps.app.goo.gl/AbCdEf")).toBeNull();
    expect(parseShopPin("91, 10")).toBeNull();
    expect(parseShopPin("10, 181")).toBeNull();
  });
});

describe("cleanShopPlace and shopLocationBody", () => {
  it("trims the place name, collapses spaces and cuts it to 100 characters", () => {
    expect(cleanShopPlace("  Erbil   Shop ")).toBe("Erbil Shop");
    expect(cleanShopPlace("   ")).toBeNull();
    expect(cleanShopPlace(null)).toBeNull();
    expect(cleanShopPlace("x".repeat(150))).toHaveLength(100);
  });

  it("builds the Cloud API location body with decimal string coordinates", () => {
    expect(shopLocationBody({ lat: 36.19, lng: 44.01, place: "Shop" })).toEqual({
      type: "location",
      location: { latitude: "36.190000", longitude: "44.010000", name: "Shop" },
    });
  });

  it("leaves the name out when the shop has none", () => {
    expect(shopLocationBody({ lat: 36.19, lng: 44.01, place: null })).toEqual({
      type: "location",
      location: { latitude: "36.190000", longitude: "44.010000" },
    });
  });
});

describe("sendWaLocation", () => {
  it("posts a location message to the buyer's number", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    const r = await sendWaLocation("PN1", "TOK", BUYER, { lat: 36.19, lng: 44.01, place: "Shop" });
    expect(r).toEqual({ ok: true, id: "wamid.L1", recipientId: BUYER });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: BUYER,
      type: "location",
      location: { latitude: "36.190000", longitude: "44.010000", name: "Shop" },
    });
  });
});

describe("sendShopLocation", () => {
  it("sends the pin inside the window, logs it, pauses the thread and writes the audit row", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    const r = await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "Shop location", now: NOW });
    expect(r).toEqual({ ok: true, id: "wamid.L1" });
    expect(h.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ storeId: "S1", direction: "OUTBOUND", content: "Shop location", externalMessageId: "wamid.L1", authorId: BUYER }),
    });
    expect(h.pauseThread).toHaveBeenCalledWith("T1", "WHATSAPP", BUYER);
    expect(h.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ tenantId: "T1", action: "app.whatsapp_send_location" }) });
  });

  it("refuses when no pin is set, without calling Meta", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, shopLat: null, shopLng: null });
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "x", now: NOW })).toEqual({ ok: false, reason: "no_pin" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses when WhatsApp is not connected", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "x", now: NOW })).toEqual({ ok: false, reason: "not_connected" });
  });

  it("refuses when the 24-hour window is closed or the buyer never wrote", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - 25 * HOUR), content: "hi" });
    expect(await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "x", now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    h.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "x", now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never writes to a buyer whose newest message is STOP", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - HOUR), content: "STOP" });
    expect(await sendShopLocation({ tenantId: "T1", to: BUYER, logText: "x", now: NOW })).toEqual({ ok: false, reason: "opted_out" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("shop pin storage", () => {
  it("reads the saved pin, or null when there is none", async () => {
    expect(await shopPinOf("T1")).toEqual({ lat: 36.19, lng: 44.01, place: "Shop" });
    h.store.findFirst.mockResolvedValue({ ...STORE, shopLat: null, shopLng: null, shopPlace: null });
    expect(await shopPinOf("T1")).toBeNull();
  });

  it("saves coordinates pasted as a Maps link, with the cleaned name", async () => {
    expect(await setShopPin("T1", "https://www.google.com/maps/@36.1911,44.0092,17z", "  Erbil  shop ")).toEqual({ ok: true });
    expect(h.store.update).toHaveBeenCalledWith({ where: { id: "S1" }, data: { shopLat: 36.1911, shopLng: 44.0092, shopPlace: "Erbil shop" } });
  });

  it("refuses text without coordinates and writes nothing", async () => {
    expect(await setShopPin("T1", "the shop near the bridge", "")).toEqual({ ok: false, reason: "bad_pin" });
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("clears the pin when the input is empty", async () => {
    expect(await setShopPin("T1", "  ", "Shop")).toEqual({ ok: true });
    expect(h.store.update).toHaveBeenCalledWith({ where: { id: "S1" }, data: { shopLat: null, shopLng: null, shopPlace: null } });
  });

  it("reports not_connected when no WhatsApp store exists", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await setShopPin("T1", "36.19, 44.01", "")).toEqual({ ok: false, reason: "not_connected" });
  });
});
