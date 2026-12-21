import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// With TELEGRAM_ENABLED unset every Telegram entry point must be inert.
const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  conversationMessage: { create: vi.fn() },
  oAuthCredential: { upsert: vi.fn(), deleteMany: vi.fn() },
  processMessage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return { ...actual, after: (fn: () => unknown) => void fn() };
});
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: h.processMessage }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { POST } from "@/app/api/webhooks/telegram/[botId]/route";
import { connectBot, disconnectBot } from "@/lib/telegram/account";
import { telegramEnabled, telegramEnabledFor } from "@/lib/telegram/flag";

const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };
beforeEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
  vi.clearAllMocks();
});
afterEach(() => {
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

describe("Telegram flag off", () => {
  it("webhook answers 404 and touches no database", async () => {
    const req = new Request("https://gituas.com/api/webhooks/telegram/123456", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "x" },
      body: JSON.stringify({ update_id: 1 }),
    });
    const res = await POST(req, { params: Promise.resolve({ botId: "123456" }) });
    expect(res.status).toBe(404);
    for (const model of [h.store, h.conversationMessage, h.oAuthCredential]) {
      for (const fn of Object.values(model)) expect(fn).not.toHaveBeenCalled();
    }
    expect(h.processMessage).not.toHaveBeenCalled();
  });

  it("connect and disconnect refuse with flag_off", async () => {
    const c = await connectBot("s1", "t1", "123456:ABC");
    expect(c).toMatchObject({ ok: false, code: "flag_off" });
    const d = await disconnectBot("s1", "t1");
    expect(d).toMatchObject({ ok: false, code: "flag_off" });
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });

  it("flag helpers are false", () => {
    expect(telegramEnabled()).toBe(false);
    expect(telegramEnabledFor("t1")).toBe(false);
  });
});
