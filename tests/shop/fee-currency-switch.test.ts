import { describe, expect, it, vi } from "vitest";

// Audit D3: 5000 typed as dinar must not stay in the box, and be saved as 5000 dollars, when the fees' currency is switched.
const set = vi.hoisted(() => [] as [initial: unknown, next: unknown][]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "id",
  useState: (initial: unknown) => [initial, (next: unknown) => set.push([initial, next])],
}));
vi.mock("@/lib/i18n/client", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { useT: () => en, useLang: () => "en" };
});
vi.mock("@/app/app/automation/shared", () => ({ useSaver: () => ({ pending: false, message: null, run: vi.fn() }), SaveMessage: () => null, SwitchRow: () => null }));

import { DeliverySection } from "@/app/app/automation/settings-sections";

type El = { type?: unknown; props?: { children?: unknown; onChange?: (e: { target: { value: string } }) => void } };
const find = (node: unknown, type: string): El | undefined => {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean);
  const el = node as El;
  if (!el?.props) return undefined;
  return el.type === type ? el : find(el.props.children, type);
};

describe("the delivery fees' currency", () => {
  it("empties the typed amounts when it is switched", () => {
    const cityFees = { erbil: "3000" };
    const settings = { deliveryCurrency: "IQD", chooseCurrency: true, defaultDm: "dm", deliveryFee: "5000", deliveryTime: "2 days", cityFees, cityTimes: {} };
    const tree = DeliverySection({ settings: settings as never, save: vi.fn() });
    find(tree, "select")!.props!.onChange!({ target: { value: "USD" } });
    expect(set).toContainEqual(["IQD", "USD"]);
    expect(set).toContainEqual(["5000", ""]);
    expect(set).toContainEqual([cityFees, {}]);
    // Times and texts stay.
    expect(set.map(([initial]) => initial)).not.toContain("2 days");
  });

  it("brings the saved amounts back on the saved currency", () => {
    set.length = 0;
    const cityFees = { erbil: "3000" };
    const settings = { deliveryCurrency: "IQD", chooseCurrency: true, defaultDm: "dm", deliveryFee: "5000", deliveryTime: "2 days", cityFees, cityTimes: {} };
    const tree = DeliverySection({ settings: settings as never, save: vi.fn() });
    find(tree, "select")!.props!.onChange!({ target: { value: "IQD" } });
    expect(set).toContainEqual(["5000", "5000"]);
    expect(set).toContainEqual([cityFees, cityFees]);
  });

  // Iraq's governorates say nothing to a shop outside Iraq: one fee, unless an amount is still saved on a city.
  it("shows the Iraqi city rows to an Iraqi shop, and to a shop abroad only while it has some saved", () => {
    const base = { defaultDm: "dm", deliveryFee: "", deliveryTime: "", cityFees: {}, cityTimes: {} };
    const shown = (over: object) => JSON.stringify(DeliverySection({ settings: { ...base, ...over } as never, save: vi.fn() })).includes('"code":"erbil"');
    expect(shown({ deliveryCurrency: "IQD", chooseCurrency: false })).toBe(true);
    expect(shown({ deliveryCurrency: "USD", chooseCurrency: true })).toBe(false);
    expect(shown({ deliveryCurrency: "USD", chooseCurrency: true, cityFees: { erbil: "3" } })).toBe(true);
  });
});
