// A notice for every fault: told once an hour on three channels, only counted after that, held back by limits, never about itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = await vi.hoisted(async () => (await import("./fault-db")).fake());
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/chat/store", () => ({ createThread: m.createThread, appendMessage: m.appendMessage }));
vi.mock("@/lib/mailer", () => ({ sendEmail: m.sendEmail }));
vi.mock("@/lib/push/send", () => ({ sendPush: m.sendPush }));

import { catchConsole, lineFault, noteRequestError } from "@/lib/ops/catch-all";
import { faultTold, flushFaults, reportFault, resetFaults, scrubKey, tellRepeats } from "@/lib/ops/fault";
import { platformOwner, resetPlatformOwner } from "@/lib/ops/platform-owner";

const NOW = Date.parse("2026-12-14T09:10:00Z");
const fault = { key: "publish instagram media_rejected", text: "پۆستێکی ئینستاگرام بڵاو نەبووەوە.", tenantId: "ws-9" };
/** Waits for what reportFault started. */
const done = () => flushFaults();
const mails = () => m.sendEmail.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.clearAllMocks();
  m.rows.clear();
  m.messages.length = 0;
  resetFaults();
  resetPlatformOwner();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", "");
  vi.stubEnv("FAULT_ALERTS", "");
  vi.stubEnv("OPS_ALERT_EMAIL", "");
  vi.stubEnv("PLATFORM_OWNER_EMAIL", "boss@example.test");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("reportFault", () => {
  it("tells the owner's chat, devices and mail at once; the shop's name stays in the chat", async () => {
    expect(reportFault(fault)).toBeUndefined();
    await done();
    expect(m.createThread).toHaveBeenCalledWith({ tenantId: "ws-boss", userId: "boss", title: "هەڵەکانی گیتواس", kind: "shop" });
    expect(m.messages).toHaveLength(1);
    expect(m.messages[0].content).toContain(fault.text);
    expect(m.messages[0].content).toContain("Shop Nine");
    expect(m.sendPush).toHaveBeenCalledTimes(1);
    expect(m.sendPush.mock.calls[0][0]).toBe("boss");
    expect(m.sendPush.mock.calls[0][1].url).toBe("/app/assistant/th-faults");
    expect(mails()).toHaveLength(1);
    expect(mails()[0].to).toBe("boss@example.test");
    expect(mails()[0].text).toContain(fault.key);
    expect(JSON.stringify([mails(), m.sendPush.mock.calls])).not.toContain("Shop Nine");
    expect(m.db.tenant.findFirst).not.toHaveBeenCalled();
  });
  it("only counts the same fault again, and a burst is one write", async () => {
    reportFault(fault);
    for (let i = 0; i < 200; i++) reportFault(fault);
    reportFault({ ...fault, n: 5 });
    await done();
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.messages).toHaveLength(1);
    expect(m.db.modelOverlay.createMany.mock.calls.filter((c) => c[0].data[0].kind === "fault")).toHaveLength(1);
    expect(m.db.modelOverlay.update.mock.calls.length).toBeLessThanOrEqual(2);
    expect(m.rows.get("fault:publish instagram media_rejected:2026-12-14T09")!.data).toMatchObject({ n: 206, told: 1, sent: true });
    vi.setSystemTime(NOW + 3_600_000);
    reportFault(fault);
    await done();
    expect(m.sendEmail).toHaveBeenCalledTimes(2);
  });
  it("tells nothing outside a running production server, or when it is switched off", async () => {
    for (const [k, v] of [["NODE_ENV", "test"], ["NEXT_PHASE", "phase-production-build"], ["FAULT_ALERTS", "0"]]) {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("NEXT_PHASE", "");
      vi.stubEnv("FAULT_ALERTS", "");
      vi.stubEnv(k, v);
      reportFault(fault);
    }
    await done();
    expect(m.db.modelOverlay.createMany).not.toHaveBeenCalled();
    expect(m.sendEmail).not.toHaveBeenCalled();
  });
  it("sends the mail to OPS_ALERT_EMAIL when there is one", async () => {
    vi.stubEnv("OPS_ALERT_EMAIL", "ops@example.test");
    reportFault(fault);
    await done();
    expect(mails()[0].to).toBe("ops@example.test");
  });
  it("tells nobody without a platform owner, and never takes another workspace", async () => {
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "");
    reportFault(fault);
    await done();
    expect(m.messages).toEqual([]);
    expect(m.sendPush).not.toHaveBeenCalled();
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(m.db.tenant.findFirst).not.toHaveBeenCalled();
    expect([...m.rows.values()][0].data.sent).toBe(false);
  });
  it("never throws, and mails once when the database is the fault", async () => {
    for (const f of [m.db.modelOverlay.createMany, m.db.user.findMany, m.db.store.findFirst]) f.mockRejectedValue(new Error("down"));
    expect(() => reportFault(fault)).not.toThrow();
    reportFault(fault);
    await done();
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    for (const f of [m.db.modelOverlay.createMany, m.db.user.findMany, m.db.store.findFirst]) f.mockReset();
  });
  it("still mails when the database never answers", async () => {
    // The clock of beforeEach only holds the date; a second one is ignored while it runs.
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const never = () => new Promise<never>(() => undefined);
    m.db.modelOverlay.createMany.mockImplementationOnce(never).mockImplementationOnce(never);
    m.db.chatThread.findFirst.mockImplementationOnce(never);
    reportFault(fault);
    // Step by step: the files it loads on first use arrive in real time.
    for (let i = 0; i < 40 && !mails().length; i++) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(5_000);
    }
    expect(mails()).toHaveLength(1);
  });
  it("holds a flood back: 20 pushes an hour, 12 mails a day, the last one saying more waits in the list", async () => {
    m.db.modelOverlay.createMany.mockImplementation(async ({ data }) => (m.rows.has(data[0].key) ? { count: 0 } : (m.rows.set(data[0].key, { ...data[0], createdAt: new Date() }), { count: 1 })));
    for (let i = 0; i < 90; i++) {
      reportFault({ key: `kind ${String.fromCharCode(65 + Math.floor(i / 26), 97 + (i % 26))}`, text: "شتێک سەرنەکەوت." });
      await done();
    }
    expect(m.sendPush).toHaveBeenCalledTimes(20);
    expect(m.sendEmail).toHaveBeenCalledTimes(12);
    expect(mails()[11].text).toContain("لیستی");
    expect(mails()[10].text).not.toContain("لیستی");
    expect(m.sendPush.mock.calls[19][1].body).toContain("لیستی");
    // Sixty kinds by name, the rest under one.
    expect(m.messages).toHaveLength(61);
    expect(m.messages[60].content).toContain("other faults");
  });
  it("gives a fault a stranger can cause only three mails a day", async () => {
    for (const area of ["a", "b", "c", "d", "e"]) {
      reportFault({ key: `browser /${area} Error`, text: "لاپەڕەیەک تێکچوو." });
      await done();
    }
    expect(m.sendEmail).toHaveBeenCalledTimes(3);
    expect(m.sendPush).toHaveBeenCalledTimes(5);
  });
  it("does not mail about a broken mailer, and says the watch's own failed mail in the chat alone", async () => {
    reportFault({ key: "log [mailer] send failed", text: "ئیمەیڵ نەنێردرا." });
    reportFault({ key: "log [watch] the mail could not be sent, the next hour tries again", text: "ئیمەیڵ نەنێردرا." });
    await done();
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(m.sendPush).toHaveBeenCalledTimes(1);
    expect(m.messages).toHaveLength(2);
  });
  it("does not report what it logs itself", async () => {
    const target = { error: vi.fn() as (...a: unknown[]) => void };
    catchConsole(target);
    m.sendEmail.mockImplementationOnce(async () => {
      target.error("[something] broke while telling");
      reportFault({ key: "from inside", text: "x" });
      return { ok: false };
    });
    reportFault(fault);
    await done();
    expect([...m.rows.values()].filter((r) => r.kind === "fault").map((r) => r.data.key)).toEqual([fault.key]);
  });
  it("keeps addresses, links, numbers and tokens out of a key", () => {
    expect(scrubKey("send to a.b@example.test at https://x.test/q failed 07701234567 P2002 id cm5x9k2abcd1234efgh5678")).toBe("send to address at link failed # P2002 id id");
  });
});

describe("the hour's total", () => {
  it("says again N times once, after the hour is over", async () => {
    reportFault(fault);
    for (let i = 0; i < 7; i++) reportFault(fault);
    await done();
    await tellRepeats(NOW + 60_000);
    expect(m.messages).toHaveLength(1);
    vi.setSystemTime(NOW + 3_600_000);
    await tellRepeats(NOW + 3_600_000);
    await tellRepeats(NOW + 7_200_000);
    expect(m.messages).toHaveLength(2);
    expect(m.messages[1].content).toContain(`${fault.key}: 7 `);
  });
  it("knows what was told at once, this hour and the one before", async () => {
    reportFault({ key: "mcp post_now internal", text: "x" });
    expect(await faultTold("mcp post_now internal", NOW)).toBe(true);
    expect(await faultTold("mcp post_now internal", NOW + 3_600_000)).toBe(true);
    expect(await faultTold("mcp post_now internal", NOW + 7_200_000)).toBe(false);
    expect(await faultTold("mcp post_now crashed", NOW)).toBe(false);
  });
});

describe("console lines and failed requests", () => {
  it("keeps only the constant words of a line", () => {
    expect(lineFault(["[oauth:tiktok] callback failed:", "token of a.b@example.test"])!.key).toBe("log [oauth:tiktok] callback failed");
    expect(lineFault([`[shop] no page "Ahmad's shop" found`])!.key).toBe("log [shop] no page … found");
    expect(lineFault([`[x] refused: the customer Ahmad wrote hello`])!.key).toBe("log [x] refused");
    expect(lineFault([`IG reply 400 {"name":"Ahmad"}`])!.key).toBe("log IG reply #");
    expect(lineFault([new TypeError("Ahmad 07701234567")])!.key).toBe("log error TypeError");
    expect(lineFault([Object.assign(new Error("secret"), { name: "PrismaClientKnownRequestError", code: "P2002" })])!.key).toBe("log error PrismaClientKnownRequestError P2002");
    expect(lineFault([" ⨯", "uncaughtException: ", new RangeError("x")])!.key).toBe("log uncaughtException RangeError");
    expect(JSON.stringify(lineFault(["a".repeat(500)]))!.length).toBeLessThan(400);
    for (const skip of ["[auth] sign-in failed: CredentialsSignin", "[mcp] write failed:"]) expect(lineFault([skip, "x"])).toBeNull();
    expect(lineFault([""])).toBeNull();
  });
  it("tells a failed request by its route and error name, and not again when Next logs it", async () => {
    const err = new TypeError("Ahmad wrote this");
    noteRequestError(err, { routePath: "/app/assistant/[id]/page" });
    expect(lineFault([" ⨯", err])).toBeNull();
    await done();
    expect([...m.rows.keys()][0]).toBe("fault:server /app/assistant/[id]/page TypeError:2026-12-14T09");
    expect(JSON.stringify([m.messages, mails()])).not.toContain("Ahmad");
  });
  it("prints the line first and unchanged, once, and then reports it", async () => {
    const original = vi.fn();
    const target = { error: original as (...a: unknown[]) => void };
    catchConsole(target);
    catchConsole(target);
    const e = new Error("x");
    target.error("[bot] failed:", e);
    expect(original).toHaveBeenCalledTimes(1);
    expect(original).toHaveBeenCalledWith("[bot] failed:", e);
    await done();
    expect([...m.rows.values()][0].data.key).toBe("log [bot] failed");
  });
});

describe("platformOwner", () => {
  it("is the verified owner of that address, with the oldest workspace they own", async () => {
    expect(await platformOwner(NOW)).toEqual({ userId: "boss", tenantId: "ws-boss", email: "boss@example.test" });
    expect(m.db.membership.findFirst.mock.calls[0]).toMatchObject([{ where: { userId: "boss", role: "OWNER" }, orderBy: { tenant: { createdAt: "asc" } } }]);
    await platformOwner(NOW + 60_000);
    expect(m.db.user.findMany).toHaveBeenCalledTimes(1);
    await platformOwner(NOW + 10 * 60_000);
    expect(m.db.user.findMany).toHaveBeenCalledTimes(2);
  });
  it("is nobody when not set, not found, or only alike", async () => {
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "");
    expect(await platformOwner(NOW)).toBeNull();
    expect(m.db.user.findMany).not.toHaveBeenCalled();
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "b_ss@example.test");
    expect(await platformOwner(NOW)).toBeNull();
    expect(m.db.membership.findFirst).not.toHaveBeenCalled();
  });
});
