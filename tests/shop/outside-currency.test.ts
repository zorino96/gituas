import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit D3: outside Iraq the delivery fee is saved in the shop's currency (dollars by default); a stored amount is never
// read in another currency.

const db = vi.hoisted(() => ({ store: { findFirst: vi.fn(), update: vi.fn() } }));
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

const stored = (over: Record<string, unknown> = {}) => ({ id: "s1", tenantId: "t1", deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryCityFees: null, ...over });
const data = () => db.store.update.mock.calls.at(-1)![0].data;

beforeEach(() => {
  vi.clearAllMocks();
  ws.current.region = "outside";
  db.store.findFirst.mockResolvedValue(stored());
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
