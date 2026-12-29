// A refused MCP call reaches the watch: counted without slowing the answer, named in the daily report, and mailed within the hour when the fault
// can only be ours. The real server answers; only the database, the mailer and the tools behind it are fakes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

type Key = { tenantId: string; month: string; metric: string };
type Row = Key & { count: number };
const h = vi.hoisted(() => {
  const counts: Row[] = [];
  const overlay = new Map<string, unknown>();
  const none = () => ({ findMany: vi.fn(async (): Promise<unknown[]> => []), count: vi.fn(async () => 0) });
  const same = (a: Key, b: Key) => a.tenantId === b.tenantId && a.month === b.month && a.metric === b.metric;
  type Where = { metric: { startsWith: string }; month: { gte?: string; lt: string } };
  const fits = (r: Row, w: Where) => r.metric.startsWith(w.metric.startsWith) && r.month < w.month.lt && (!w.month.gte || r.month >= w.month.gte);
  const usage = {
    upsert: vi.fn(async (a: { create: Row }): Promise<unknown> => {
      const row = counts.find((r) => same(r, a.create));
      if (row) row.count++;
      else counts.push({ ...a.create });
      return {};
    }),
    findMany: vi.fn(async (a: { where: Where }) => counts.filter((r) => fits(r, a.where))),
    deleteMany: vi.fn(async (a: { where: Where }) => {
      for (let i = counts.length - 1; i >= 0; i--) if (fits(counts[i], a.where)) counts.splice(i, 1);
      return { count: 0 };
    }),
  };
  return {
    counts,
    overlay,
    usage,
    sendEmail: vi.fn(async (_: { to: string; subject: string; text: string; html: string }) => ({ ok: true })),
    db: {
      usage,
      auditLog: none(),
      scheduledPost: none(),
      chatMessage: none(),
      chatRun: none(),
      conversationMessage: none(),
      outboxJob: none(),
      oAuthState: none(),
      oAuthPageChoice: none(),
      oAuthCredential: none(),
      store: none(),
      tenant: none(),
      invoice: none(),
      modelOverlay: {
        findUnique: async (a: { where: { key: string } }) => overlay.get(a.where.key) ?? null,
        createMany: async (a: { data: { key: string }[] }) => {
          if (overlay.has(a.data[0].key)) return { count: 0 };
          overlay.set(a.data[0].key, a.data[0]);
          return { count: 1 };
        },
        deleteMany: async () => ({ count: 0 }),
      },
    },
  };
});
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/mailer", () => ({ sendEmail: h.sendEmail }));

import { mcpWords } from "@/lib/i18n/mcp-words";
import type { McpAuth } from "@/lib/mcp/auth";
import { refusalLine } from "@/lib/mcp/refusal-log";
import { planWords } from "@/lib/mcp/plan-voice";
import { handleMcp } from "@/lib/mcp/server";
import { TOO_MANY_LINKS } from "@/lib/mcp/tools/links";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { dailyReport, tickWatch, urgentAlerts } from "@/lib/ops/watch";

const w = mcpWords("en").refuse;
const HOUR = 3_600_000;
const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "ws-1", role: "OWNER", scopes: ["read", "post", "reply", "message"], zone: "Asia/Baghdad" } as unknown as McpAuth;
const SECRET = "call 07501234567";

/** What the fake tool does next. */
let answer: () => { text: string; isError?: boolean } = () => ({ text: "ok" });
const tool: McpToolDef = {
  name: "post_instagram",
  title: "t",
  description: "d",
  scope: "post",
  inputSchema: { media_id: z.string().optional(), surface: z.enum(["story"]).optional(), texts: z.record(z.string(), z.number()).optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  run: async () => answer(),
};
async function call(args: Record<string, unknown> = {}): Promise<string> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool.name, arguments: args } });
  const res = await handleMcp(new Request("https://gituas.com/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body }), auth, [tool]);
  return res.text();
}
const refused = async (text: string, times = 1) => {
  answer = () => ({ text, isError: true });
  for (let i = 0; i < times; i++) await call({ media_id: SECRET });
};
const metrics = () => h.counts.map((r) => `${r.metric} ${r.count}`);
const alerts = async (now = Date.now()) => (await urgentAlerts(now)).filter((a) => a.id === "mcp_refused");

beforeEach(() => {
  h.counts.length = 0;
  h.overlay.clear();
  h.sendEmail.mockClear();
  h.usage.upsert.mockClear();
  vi.useRealTimers();
  process.env.OPS_ALERT_EMAIL = "ops@example.test";
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("counting", () => {
  it("adds up per tool and refusal, with the workspace and no value", async () => {
    await refused(w.storyNotApplied, 2);
    await refused(`${SECRET} is not something this tool takes`);
    expect(metrics()).toEqual(["mcp_refused:post_instagram:storyNotApplied 2", "mcp_refused:post_instagram:in other words 1"]);
    expect(h.counts[0].tenantId).toBe("ws-1");
    expect(JSON.stringify(h.counts)).not.toContain("0750");
  });
  it("counts nothing for an answer that went through", async () => {
    answer = () => ({ text: "ok" });
    await call({ media_id: "m1" });
    expect(h.counts).toEqual([]);
  });
  it("keeps only the tool's own argument names, never a key the caller made up", async () => {
    await call({ surface: SECRET, texts: { secretname: "x" } });
    expect(metrics()).toEqual(["mcp_refused:post_instagram:arguments at surface, texts 1"]);
  });
  it("counts a tool that threw", async () => {
    answer = () => {
      throw new Error(SECRET);
    };
    await call();
    expect(metrics()).toEqual(["mcp_refused:post_instagram:crashed 1"]);
  });
  it("answers the app byte for byte the same when the count fails or never ends", async () => {
    answer = () => ({ text: w.internal, isError: true });
    const good = await call();
    h.usage.upsert.mockRejectedValueOnce(new Error("down"));
    expect(await call()).toBe(good);
    h.usage.upsert.mockImplementationOnce(() => {
      throw new Error("down");
    });
    expect(await call()).toBe(good);
    h.usage.upsert.mockImplementationOnce(() => new Promise(() => undefined));
    expect(await call()).toBe(good);
  });
});

describe("what a refusal is called", () => {
  const openai = planWords("openai").refuse;
  it.each([
    [w.postLeft(0)],
    [w.replyLeft(0)],
    [w.messageLeft(0)],
    [w.actionLeft(0)],
    [w.monthFull("post", 20, "1 May", "https://x.test", "$4")],
    [w.readsFull(300, "https://x.test", "$4")],
    [openai.monthFull("reply", 20, "1 May", "https://x.test", "")],
    [openai.readsFull(300, "https://x.test", "")],
    [w.planFull(2)],
    [w.mediaSize(100)],
    [TOO_MANY_LINKS],
  ])("a plan limit: %s", (text) => {
    expect(refusalLine("t", text)).toBe("mcp t refused: limit");
  });
  it("knows nothing-connected, a missing role and coming soon", () => {
    expect(refusalLine("t", w.notConnected("Instagram"))).toBe("mcp t refused: notConnected");
    expect(refusalLine("t", "No account is connected yet. Use get_connect_link")).toBe("mcp t refused: notConnected");
    expect(refusalLine("t", "This workspace role may not use this tool.")).toBe("mcp t refused: role");
    expect(refusalLine("t", mcpWords("en").telegram.soon)).toBe("mcp t refused: soon");
  });
});

describe("the urgent alert", () => {
  it.each([["internal"], ["storyNotApplied"], ["carouselNotApplied"]] as const)("tells %s at once", async (name) => {
    await refused(w[name]);
    const [a, ...more] = await alerts();
    expect(more).toEqual([]);
    expect(a.text).toContain("post_instagram");
    expect(a.text).toContain(name);
    expect(a.text).toContain("ws-1");
  });
  it("still tells it in the next hour, and no longer after that", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-14T10:40:00Z") });
    await refused(w.internal);
    expect(await alerts(Date.parse("2026-12-14T11:00:20Z"))).toHaveLength(1);
    expect(await alerts(Date.parse("2026-12-14T12:00:20Z"))).toHaveLength(0);
  });
  it("tells one argument turned back three times in an hour, not twice", async () => {
    await call({ surface: "x" });
    await call({ surface: "y" });
    expect(await alerts()).toEqual([]);
    await call({ surface: "z", media_id: 5 });
    const found = await alerts();
    expect(found.map((a) => a.key)).toEqual(["mcp_refused:post_instagram args surface"]);
    expect(found[0].text).toContain("surface");
  });
  it("tells the chat tool refusing what the MCP face let through, three times", async () => {
    await refused("Those arguments do not fit this tool. Check the argument names and values and try again.", 3);
    expect(await alerts()).toHaveLength(1);
  });
  it("stays quiet on the ordinary path and on a mistake of the app's", async () => {
    for (const text of [w.scope, w.rate, w.burst, w.postLeft(0), w.notConnected("TikTok"), "This workspace role may not use this tool.", w.storyNeedsMedia]) await refused(text, 4);
    expect(await alerts()).toEqual([]);
  });
  it("mails each fault once a day, a second kind of fault too", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-14T00:30:00Z") });
    const urgent = () => h.sendEmail.mock.calls.filter((c) => c[0].subject.includes("بەپەلە"));
    await refused(w.storyNotApplied);
    await tickWatch(Date.parse("2026-12-14T01:00:05Z"));
    await refused(w.storyNotApplied);
    await tickWatch(Date.parse("2026-12-14T02:00:05Z"));
    expect(urgent()).toHaveLength(1);
    vi.setSystemTime(Date.parse("2026-12-14T02:30:00Z"));
    await refused(w.internal);
    await tickWatch(Date.parse("2026-12-14T03:00:05Z"));
    expect(urgent()).toHaveLength(2);
    expect(JSON.stringify(h.sendEmail.mock.calls)).not.toContain("0750");
  });
});

describe("the daily report", () => {
  const NOW = Date.parse("2026-12-14T05:00:30Z");
  const on = async (hoursAgo: number, text: string, times: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW - hoursAgo * HOUR);
    await refused(text, times);
  };
  it("names a refusal from the first one, when there are more than the day before", async () => {
    await on(30, w.storyNeedsMedia, 3);
    await on(5, w.storyNeedsMedia, 3);
    await on(5, w.mediaMissing, 2);
    await on(5, w.mediaType, 1);
    await on(5, w.postLeft(0), 9);
    const r = await dailyReport(NOW);
    expect(r.counts.mcp_refused).toEqual({ "post_instagram storyNeedsMedia": 3, "post_instagram mediaMissing": 2, "post_instagram mediaType": 1 });
    expect(r.text).toContain("post_instagram mediaMissing: 2");
    expect(r.text).not.toContain("storyNeedsMedia");
    expect(r.text).toContain("post_instagram mediaType: 1");
    expect(r.text).not.toContain("limit");
    // The ordinary path is in the day's total and nowhere else.
    expect(r.text).toContain("15 (3)");
  });
  it("keeps the counts for fourteen days", async () => {
    await on(15 * 24, w.internal, 1);
    await on(5, w.internal, 1);
    await tickWatch(NOW);
    expect(h.counts).toHaveLength(1);
  });
});
