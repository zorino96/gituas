import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ loaded: 0, onNewOrder: vi.fn(), db: { order: { upsert: vi.fn(), findFirst: vi.fn() } } }));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/telegram/owner-alerts-hooks", () => {
  h.loaded++;
  return { onNewOrder: h.onNewOrder };
});

const { openOrder } = await import("@/lib/orders/auto");

const msg = { id: "m1", authorId: "u1", externalThreadId: "t", authorHandle: null, channelType: "DM", store: { id: "s1", tenantId: "t1" } };
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  delete process.env.TELEGRAM_OWNER_ALERTS;
  h.loaded = 0;
  vi.clearAllMocks();
  h.db.order.upsert.mockResolvedValue({ id: "o1" });
  h.db.order.findFirst.mockResolvedValue(null);
});
afterEach(() => {
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("hot-path hooks with the flag off", () => {
  it("openOrder never requests the hooks module and makes no extra database call", async () => {
    expect(await openOrder(msg, null)).toBe("o1");
    await flush();
    expect(h.loaded).toBe(0);
    expect(h.onNewOrder).not.toHaveBeenCalled();
    expect(h.db.order.upsert).toHaveBeenCalledTimes(1);
    expect(h.db.order.findFirst).toHaveBeenCalledTimes(1);
  });

  it("flag on: the hook is called with the order id and openOrder does not wait for it", async () => {
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    h.onNewOrder.mockReturnValue(new Promise(() => undefined));
    expect(await openOrder(msg, null)).toBe("o1");
    await flush();
    expect(h.onNewOrder).toHaveBeenCalledWith("o1");
  });

  it("flag on and the hooks module failing to load never breaks the order", async () => {
    process.env.TELEGRAM_OWNER_ALERTS = "1";
    h.onNewOrder.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(await openOrder(msg, null)).toBe("o1");
    await flush();
  });
});

// The shape of every call site: the env test first, the import dynamic, nothing awaited.
const SITES: [string, number][] = [
  ["src/lib/shop/pipeline.ts", 1],
  ["src/lib/shop/outbox.ts", 4],
  ["src/lib/orders/auto.ts", 1],
  ["src/lib/publishers/ig-upkeep.ts", 1],
  ["src/lib/publishers/youtube-upkeep.ts", 1],
  ["src/app/api/cron/billing/route.ts", 1],
];

describe("the call sites", () => {
  for (const [file, n] of SITES) {
    it(`${file} has ${n} guarded fire-and-forget line(s)`, () => {
      const lines = readFileSync(file, "utf8").split("\n").filter((l) => l.includes("owner-alerts-hooks"));
      expect(lines).toHaveLength(n);
      for (const l of lines) {
        expect(l.trim()).toMatch(/^if \(process\.env\.TELEGRAM_OWNER_ALERTS === "1"[^)]*\)* void import\("@\/lib\/telegram\/owner-alerts-hooks"\)\.then\(\(m\) => m\.\w+\(.*\)\)\.catch\(\(\) => \{\}\);$/);
        expect(l).not.toMatch(/await/);
      }
    });
  }
  it("the webhook route test is the first thing on its gate line", () => {
    const l = readFileSync("src/app/api/webhooks/telegram/[botId]/route.ts", "utf8").split("\n").find((x) => x.includes("owner-gate")) ?? "";
    expect(l.trim().startsWith('if (process.env.TELEGRAM_OWNER_ALERTS === "1" &&')).toBe(true);
  });
});
