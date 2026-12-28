import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit D3: outside Iraq the delivery fee is saved in the shop's currency (dollars by default); a stored amount is never
// read in another currency.

const db = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  productVariant: { findFirst: vi.fn() },
  product: { create: vi.fn() },
  order: { create: vi.fn() },
}));
const ws = vi.hoisted(() => ({ current: { id: "t1", role: "OWNER", region: "outside" as string | null } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ws.current }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});

import { saveStoreSettingsAction } from "@/app/app/automation/actions";
import { storeView } from "@/app/app/automation/store-view";
import { saveProductAction } from "@/app/app/automation/actions";
import { saveOrderAction } from "@/app/app/orders/actions";
import { autoOrderData } from "@/lib/orders/auto";
import { guessCurrency, shopCurrency } from "@/lib/workspace/outside";

const stored = (over: Record<string, unknown> = {}) => ({ id: "s1", tenantId: "t1", deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryCityFees: null, ...over });
const data = () => db.store.update.mock.calls.at(-1)![0].data;

beforeEach(() => {
  vi.clearAllMocks();
  ws.current.region = "outside";
  db.store.findFirst.mockResolvedValue(stored());
  db.tenant.findUnique.mockImplementation(async () => ({ region: ws.current.region, timeZone: null }));
  db.productVariant.findFirst.mockResolvedValue(null);
  db.product.create.mockResolvedValue({ id: "p1" });
  db.order.create.mockResolvedValue({ id: "o1" });
});

describe("saving the delivery fee", () => {
  it("is in dollars for a shop outside Iraq", async () => {
    expect(await saveStoreSettingsAction("s1", { deliveryFee: "5", cityFees: { erbil: "2.50" } })).toMatchObject({ ok: true });
    expect(data()).toMatchObject({ deliveryFeeMinor: 500, deliveryCurrency: "USD", deliveryCityFees: { erbil: 250 } });
  });

  it("stays dinar in Iraq, whatever the request names", async () => {
    ws.current.region = "iraq";
    await saveStoreSettingsAction("s1", { deliveryFee: "5000", deliveryCurrency: "USD" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 5000, deliveryCurrency: "IQD" });
  });

  it("keeps a stored dinar fee in dinar until the owner picks another currency", async () => {
    db.store.findFirst.mockResolvedValue(stored({ deliveryFeeMinor: 5000 }));
    await saveStoreSettingsAction("s1", { deliveryFee: "5000", cityFees: {}, deliveryCurrency: "IQD" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 5000, deliveryCurrency: "IQD" });
    await saveStoreSettingsAction("s1", { deliveryFee: "5", cityFees: {}, deliveryCurrency: "USD" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 500, deliveryCurrency: "USD" });
  });

  it("does not turn stored city fees into another currency when only the flat fee is changed", async () => {
    db.store.findFirst.mockResolvedValue(stored({ deliveryCityFees: { erbil: 3000 } }));
    await saveStoreSettingsAction("s1", { deliveryFee: "4000" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 4000, deliveryCurrency: "IQD" });
  });
});

describe("the settings form", () => {
  const row = (over: Record<string, unknown>) => ({ stopBefore: null, webhooksAt: null, deliveryCityTimes: null, ...stored(), ...over }) as never;

  it("shows a stored amount in its own currency, dollars with cents", () => {
    expect(storeView(row({ deliveryFeeMinor: 5000 }), "outside")).toMatchObject({ deliveryFee: "5000", deliveryCurrency: "IQD", chooseCurrency: true });
    expect(storeView(row({ deliveryFeeMinor: 550, deliveryCurrency: "USD" }), "outside")).toMatchObject({ deliveryFee: "5.50", deliveryCurrency: "USD" });
  });

  it("starts an outside shop with no fee on dollars, and leaves Iraq on dinar", () => {
    expect(storeView(row({}), "outside")).toMatchObject({ deliveryCurrency: "USD" });
    expect(storeView(row({ deliveryFeeMinor: 5000 }), "iraq")).toMatchObject({ deliveryFee: "5000", deliveryCurrency: "IQD", chooseCurrency: false });
  });
});

describe("the currency of a shop outside Iraq", () => {
  it("guesses from the time zone, and dollars for the rest", () => {
    const zones: Record<string, string> = {
      "Europe/London": "GBP",
      "Europe/Berlin": "EUR",
      "Europe/Stockholm": "SEK",
      "Europe/Oslo": "NOK",
      "Europe/Copenhagen": "DKK",
      "Europe/Zurich": "CHF",
      "Europe/Warsaw": "PLN",
      "Europe/Istanbul": "TRY",
      "America/New_York": "USD",
      "America/Toronto": "CAD",
      "America/Mexico_City": "MXN",
      "America/Sao_Paulo": "BRL",
      "America/Manaus": "BRL",
      "America/Bogota": "COP",
      "America/Argentina/Buenos_Aires": "ARS",
      "America/Santiago": "CLP",
      "America/Lima": "PEN",
      "Australia/Sydney": "AUD",
      "Asia/Tokyo": "USD",
    };
    for (const [zone, money] of Object.entries(zones)) expect(guessCurrency(zone), zone).toBe(money);
    expect(guessCurrency(null)).toBe("USD");
  });

  it("is the newest product's, else the time zone's, and dinar in Iraq", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "outside", timeZone: "Europe/Berlin" });
    expect(await shopCurrency("t1")).toBe("EUR");
    db.productVariant.findFirst.mockResolvedValue({ currency: "GBP" });
    expect(await shopCurrency("t1")).toBe("GBP");
    db.tenant.findUnique.mockResolvedValue({ region: "iraq", timeZone: "Europe/Berlin" });
    expect(await shopCurrency("t1")).toBe("IQD");
    db.tenant.findUnique.mockResolvedValue({ region: null, timeZone: null });
    expect(await shopCurrency("t1")).toBe("IQD");
  });

  const product = (price: string, currency: string) => saveProductAction("s1", null, { name: "Bag", description: "", photos: [], variants: [{ label: "", price, currency, inStock: true }] });
  const variants = () => db.product.create.mock.calls.at(-1)![0].data.variants.create;

  it("saves a product in its own currency, a comma read as cents", async () => {
    db.product.create.mockResolvedValue({ id: "p1" });
    expect(await product("12,50", "EUR")).toMatchObject({ ok: true });
    expect(variants()).toEqual([expect.objectContaining({ amountMinor: 1250, currency: "EUR" })]);
    await product("12,50", "USD");
    expect(variants()).toEqual([expect.objectContaining({ amountMinor: 1250, currency: "USD" })]);
    await product("45.000", "COP");
    expect(variants()).toEqual([expect.objectContaining({ amountMinor: 4500000, currency: "COP" })]);
  });

  it("gives Iraq only dinar and dollars, read as before", async () => {
    ws.current.region = "iraq";
    await product("25,000", "EUR");
    expect(variants()).toEqual([expect.objectContaining({ amountMinor: 25000, currency: "IQD" })]);
    await product("12,50", "USD");
    expect(variants()).toEqual([expect.objectContaining({ amountMinor: 125000, currency: "USD" })]);
  });

  it("saves an order typed with a comma in its own currency", async () => {
    const order = { customerName: "Ana", phone: "", city: "", address: "", productId: "", variantLabel: "", price: "12,50", currency: "BRL", deliveryFee: "5,00", cod: true, status: "NEW", note: "" };
    expect(await saveOrderAction(null, order)).toMatchObject({ ok: true });
    expect(db.order.create.mock.calls[0][0].data).toMatchObject({ amountMinor: 1250, deliveryFeeMinor: 500, currency: "BRL" });
  });

  it("saves delivery fees in the shop's currency when none is named, and keeps a stored one", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "outside", timeZone: "Europe/Berlin" });
    await saveStoreSettingsAction("s1", { deliveryFee: "4,50" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 450, deliveryCurrency: "EUR" });
    db.store.findFirst.mockResolvedValue(stored({ deliveryFeeMinor: 500, deliveryCurrency: "GBP" }));
    await saveStoreSettingsAction("s1", { deliveryFee: "6" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 600, deliveryCurrency: "GBP" });
    db.store.findFirst.mockResolvedValue(stored({ deliveryCityFees: { erbil: 300 }, deliveryCurrency: "CHF" }));
    await saveStoreSettingsAction("s1", { deliveryFee: "7", deliveryCurrency: "USD" });
    expect(data()).toMatchObject({ deliveryFeeMinor: 700, deliveryCurrency: "CHF" });
  });

  it("shows stored fees in their currency, and starts unsaved ones on the shop's", () => {
    const row = (over: Record<string, unknown>) => ({ stopBefore: null, webhooksAt: null, deliveryCityTimes: null, ...stored(), ...over }) as never;
    expect(storeView(row({ deliveryFeeMinor: 450, deliveryCurrency: "EUR" }), "outside")).toMatchObject({ deliveryFee: "4.50", deliveryCurrency: "EUR" });
    expect(storeView(row({ deliveryFeeMinor: 9990, deliveryCurrency: "CLP" }), "outside")).toMatchObject({ deliveryFee: "9990", deliveryCurrency: "CLP" });
    expect(storeView(row({}), "outside", undefined, "MXN")).toMatchObject({ deliveryCurrency: "MXN" });
  });

  it("puts no fee on an automatic order when the fee is in another currency than the price", () => {
    const msg = (region: string | null, deliveryCurrency: string) => ({ id: "m1", authorHandle: "a", channelType: "DM", store: { id: "s1", tenantId: "t1", deliveryCurrency, tenant: { region } } });
    const item = { id: "p1", name: "Bag", variants: [{ label: "", amountMinor: 1250, currency: "EUR", inStock: true }] };
    expect(autoOrderData(msg("outside", "EUR"), item, { deliveryFeeMinor: 450 })).toMatchObject({ currency: "EUR", deliveryFeeMinor: 450 });
    expect(autoOrderData(msg("outside", "GBP"), item, { deliveryFeeMinor: 450 })).toMatchObject({ currency: "EUR", deliveryFeeMinor: null });
    // In Iraq the order is opened as it always was.
    expect(autoOrderData(msg("iraq", "IQD"), item, { deliveryFeeMinor: 5000 })).toMatchObject({ currency: "EUR", deliveryFeeMinor: 5000 });
  });
});
