// The watch and the fault notices together: an emergency goes three ways, one that reached nobody is tried again, one already told is not repeated.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = await vi.hoisted(async () => (await import("./fault-db")).fake());
const refusalsIn = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/chat/store", () => ({ createThread: m.createThread, appendMessage: m.appendMessage }));
vi.mock("@/lib/mailer", () => ({ sendEmail: m.sendEmail }));
vi.mock("@/lib/push/send", () => ({ sendPush: m.sendPush }));
vi.mock("@/lib/ops/refusals", () => ({ refusalsIn, purgeRefusals: vi.fn(), countRefusal: vi.fn() }));
vi.mock("@/lib/chat/turn", () => ({ remainingOf: vi.fn() }));
vi.mock("@/lib/chat/loop", () => ({ quickTitle: () => "q" }));

import { noteCrash, noteRefusal } from "@/lib/mcp/refusal-log";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { flushFaults, reportFault, resetFaults } from "@/lib/ops/fault";
import { resetPlatformOwner } from "@/lib/ops/platform-owner";
import { tickWatch, urgentAlerts } from "@/lib/ops/watch";

// 02:00 in Baghdad: no daily report yet.
const NOW = Date.parse("2026-12-13T23:00:10Z");
const own = [{ tool: "post_now", name: "internal", tenantId: "ws-9", hour: "2026-12-13T22", n: 1 }];
const urgentKey = "watch:alert:mcp_refused:post_now internal:2026-12-14";

beforeEach(() => {
  vi.clearAllMocks();
  m.rows.clear();
  m.messages.length = 0;
  resetFaults();
  resetPlatformOwner();
  refusalsIn.mockResolvedValue([]);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("OPS_ALERT_EMAIL", "");
  vi.stubEnv("PLATFORM_OWNER_EMAIL", "boss@example.test");
  vi.stubEnv("NEXT_PHASE", "");
  vi.stubEnv("FAULT_ALERTS", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("an emergency", () => {
  it("goes to the chat, the devices and the mail", async () => {
    refusalsIn.mockResolvedValue(own);
    await tickWatch(NOW);
    expect(m.messages).toHaveLength(1);
    expect(m.sendPush).toHaveBeenCalledTimes(1);
    expect(m.sendEmail.mock.calls[0][0].to).toBe("boss@example.test");
    expect(m.rows.has(urgentKey)).toBe(true);
  });
  it("that reached nobody is not remembered as sent", async () => {
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "");
    refusalsIn.mockResolvedValue(own);
    await (await import("@/lib/ops/watch")).tickWatch(NOW + 3_600_000);
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect([...m.rows.keys()].filter((k) => k.startsWith("watch:alert"))).toEqual([]);
  });
});

describe("a refusal that is our own fault", () => {
  it("is told at once, and the watch does not tell it again", async () => {
    vi.stubEnv("NODE_ENV", "production");
    noteRefusal("post_now", mcpWords("en").refuse.internal, "ws-9", []);
    noteCrash("post_youtube", "ws-9");
    await flushFaults();
    expect(m.sendEmail).toHaveBeenCalledTimes(2);
    expect(m.messages[0].content).toContain("post_now");
    refusalsIn.mockResolvedValue(own);
    expect(await urgentAlerts(NOW)).toEqual([]);
  });
  it("is not a second notice when the failed write was told already", async () => {
    vi.stubEnv("NODE_ENV", "production");
    reportFault({ key: "mcp post_now error", text: "x", tenantId: "ws-9" });
    noteRefusal("post_now", mcpWords("en").refuse.internal, "ws-9", []);
    await flushFaults();
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    refusalsIn.mockResolvedValue(own);
    expect(await urgentAlerts(NOW)).toEqual([]);
  });
  it("is still told by the watch when the notice at once did not happen", async () => {
    refusalsIn.mockResolvedValue(own);
    expect((await urgentAlerts(NOW)).map((a) => a.id)).toEqual(["mcp_refused"]);
  });
  it("says nothing at once about an ordinary refusal", async () => {
    vi.stubEnv("NODE_ENV", "production");
    noteRefusal("post_now", mcpWords("en").refuse.scope, "ws-9", []);
    await flushFaults();
    expect(m.sendEmail).not.toHaveBeenCalled();
  });
});
