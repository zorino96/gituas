// Every place that records a failure for a person tells the owner's notice: once, with a key of our own words, never on a success or an
// ordinary limit, and a notice that throws changes nothing. The database, the platforms and the notice itself are all stand-ins.
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const h = vi.hoisted(() => {
  const fns = new Map<string, ReturnType<typeof vi.fn>>();
  const byDefault = (method: string) => () => {
    if (method === "findMany") return Promise.resolve([]);
    if (method === "count") return Promise.resolve(0);
    if (method === "updateMany") return Promise.resolve({ count: 0 });
    return Promise.resolve(null);
  };
  const fn = (name: string) => {
    let f = fns.get(name);
    if (!f) fns.set(name, (f = vi.fn(byDefault(name.split(".")[1]))));
    return f;
  };
  const models = (model: string) => new Proxy({}, { get: (_, method: string) => fn(`${model}.${method}`) });
  const db: object = new Proxy(
    {},
    {
      get: (_, model: string) => {
        if (model === "then") return undefined;
        if (model === "$transaction") return (cb: (tx: object) => unknown) => Promise.resolve(cb(db));
        if (model === "$queryRaw" || model === "$executeRaw") return () => Promise.resolve(1);
        return models(model);
      },
    },
  );
  return {
    db,
    fn,
    fns,
    reportFault: vi.fn(),
    accountFor: vi.fn(),
    sendDm: vi.fn(),
    takeDaily: vi.fn(),
    facebook: vi.fn(),
    lists: vi.fn(),
    getLink: vi.fn(),
    signature: vi.fn(),
    decrypt: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/ops/fault", () => ({ reportFault: h.reportFault }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor, sendDm: h.sendDm, hideComment: vi.fn(), likeComment: vi.fn(), privateReply: vi.fn(), replyToComment: vi.fn() }));
vi.mock("@/lib/ai/slots", async (original) => ({ ...(await original<object>()), takeDaily: h.takeDaily }));
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: h.facebook }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: h.lists }));
vi.mock("@/lib/billing/wayl", () => ({ getLink: h.getLink, createLink: vi.fn(), invalidateIfPending: vi.fn(), signatureValid: h.signature, PAID_STATUS: "Complete", waylConfigured: () => true, waylEnv: () => "test" }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: h.decrypt, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/studio/wallet", () => ({ chargeWallet: vi.fn(), refundWallet: vi.fn(), topUpWallet: vi.fn() }));

import { executeClaimedRun } from "@/lib/chat/confirm";
import { argsHashOf, settleStaleRuns as settleChatRuns } from "@/lib/chat/store";
import { runCommentBatches, type BatchDeps } from "@/lib/comments/batch";
import { audit } from "@/lib/mcp/tools/write-support";
import { publishForWorkspace } from "@/lib/merchant/publish-core";
import { runScheduledPost } from "@/lib/merchant/scheduled-run";
import { confirmInvoice } from "@/lib/billing/invoices";
import { noteFault, ordinaryPublishRefusal, ordinaryRefusal } from "@/lib/ops/fault-words";
import { igUpkeep } from "@/lib/publishers/ig-upkeep";
import { finishPendingInstagram } from "@/lib/publishers/instagram-finish";
import { runJob } from "@/lib/shop/outbox";
import { settleStaleRuns as settleRuleRuns } from "@/lib/shop/rules/db";
import { failAsset } from "@/lib/studio/jobs";
import { reportEdit } from "@/lib/videoedit/queue";
import { recordStatus } from "@/lib/whatsapp/status";
import { POST as waylPost } from "@/app/api/billing/wayl/route";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const keys = () => h.reportFault.mock.calls.map((c) => (c[0] as { key: string }).key);
/** Technical words only: no digits, no punctuation, nothing that could be an id, an address or a person's words. */
const CLEAN = /^[A-Za-z_]+( [A-Za-z_]+)*$/;
function told(...expected: string[]) {
  expect(keys()).toEqual(expected);
  for (const [f] of h.reportFault.mock.calls as [{ key: string; text: string }][]) {
    expect(f.key).toMatch(CLEAN);
    expect(f.text).toMatch(/[؀-ۿ]/);
    expect(f.text).not.toMatch(/https?:|@|\d{3}/);
  }
  h.reportFault.mockClear();
}
const answer = (name: string, value: unknown) => h.fn(name).mockResolvedValue(value);

beforeEach(() => {
  h.fns.clear();
  for (const m of [h.reportFault, h.accountFor, h.sendDm, h.takeDaily, h.facebook, h.lists, h.getLink, h.signature, h.decrypt]) m.mockReset();
  h.takeDaily.mockResolvedValue(1);
  h.lists.mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [], TELEGRAM: [] });
});

describe("the one door", () => {
  it("sends a clean key, one sentence per kind, and a count only above one", () => {
    noteFault("outbox", "PRIVATE_REPLY expired", "t1", 1);
    expect(h.reportFault).toHaveBeenCalledWith({ key: "outbox PRIVATE_REPLY expired", text: expect.any(String), tenantId: "t1" });
    h.reportFault.mockClear();
    noteFault("rule", "stale", undefined, 3);
    expect(h.reportFault).toHaveBeenCalledWith({ key: "rule stale", text: expect.any(String), n: 3 });
  });

  it("never throws", () => {
    h.reportFault.mockImplementation(() => {
      throw new Error("the notice is broken");
    });
    expect(() => noteFault("cron", "ad videos")).not.toThrow();
  });

  it("knows the ordinary refusals in every language", () => {
    expect(ordinaryRefusal(ckb.errors.window24h)).toBe(true);
    expect(ordinaryRefusal(en.errors.window24h)).toBe(true);
    expect(ordinaryRefusal("Something else")).toBe(false);
    expect(ordinaryPublishRefusal(ckb.publish.blockPickAccount)).toBe(true);
    expect(ordinaryPublishRefusal(ckb.actions.publish.ytDayLimit(30))).toBe(true);
    expect(ordinaryPublishRefusal('Instagram publish 400: {"code":9,"error_subcode":2207042}')).toBe(true);
    expect(ordinaryPublishRefusal("This account is not connected any more — reconnect.")).toBe(false);
    expect(ordinaryPublishRefusal(undefined)).toBe(false);
  });
});

describe("publishing", () => {
  const ws = { id: "t1", role: "OWNER" as const };
  const post = { caption: "hello", targets: ["FB" as const] };

  it("tells a failed target once, and neither a success nor a daily limit", async () => {
    h.facebook.mockResolvedValue({ ok: false, error: 'Facebook publish 400: {"code":190}' });
    await publishForWorkspace(ws, post);
    expect(h.reportFault.mock.calls[0][0]).toMatchObject({ tenantId: "t1" });
    told("publish facebook reconnect");

    h.facebook.mockResolvedValue({ ok: true });
    await publishForWorkspace(ws, post);
    h.facebook.mockResolvedValue({ ok: false, error: "This Page reached Facebook's limit of Reels for today." });
    await publishForWorkspace(ws, post);
    told();
  });

  it("answers the same when the notice throws", async () => {
    h.facebook.mockResolvedValue({ ok: false, error: "no" });
    h.reportFault.mockImplementation(() => {
      throw new Error("broken");
    });
    await expect(publishForWorkspace(ws, post)).resolves.toEqual([{ target: "FB", ok: false, error: "no" }]);
  });

  it("tells a scheduled post whose publish threw", async () => {
    h.lists.mockRejectedValue(new Error("database"));
    await runScheduledPost({ tenantId: "t1", input: post });
    told("scheduled publish threw");
  });

  it("tells a parked Instagram video that will not go out, once", async () => {
    const row = { id: "p1", tenantId: "t1", igUserId: "ig", containerId: "c", createdAt: new Date(0) };
    answer("igPending.findMany", [row]);
    answer("igPending.updateMany", { count: 1 });
    await finishPendingInstagram();
    told("publish instagram file");

    // Another call got there first: nothing was written, so nothing is told.
    answer("igPending.updateMany", { count: 0 });
    await finishPendingInstagram();
    told();
  });
});

describe("automatic replies", () => {
  const job = (over: Record<string, unknown> = {}, store: Record<string, unknown> = {}) => ({
    id: "j1",
    storeId: "s1",
    messageId: "m1",
    kind: "DM_ANSWER",
    attempts: 0,
    createdAt: new Date(),
    recipientId: "r",
    payload: { recipientId: "r", message: { text: "x" } },
    store: { id: "s1", tenantId: "t1", automationEnabled: true, pausedReason: null, ...store },
    message: { platform: "META_FACEBOOK", channelType: "DM" },
    ...over,
  });
  const run = async (result: unknown, over: Record<string, unknown> = {}, store: Record<string, unknown> = {}) => {
    answer("outboxJob.updateMany", { count: 1 });
    answer("outboxJob.findUnique", job(over, store));
    h.accountFor.mockResolvedValue({ platform: "META_FACEBOOK" });
    h.sendDm.mockResolvedValue(result);
    await runJob("j1", { immediate: true });
  };
  const fail = (failure: string) => ({ ok: false, failure, error: "400 no" });

  it("tells a reply that ends for good", async () => {
    await run(fail("too_long"));
    told("outbox DM_ANSWER too_long");
    await run(fail("rate"), { attempts: 4 });
    told("outbox DM_ANSWER rate");
  });

  it("is silent on a sent reply, a retry, the window and a buyer who is gone", async () => {
    await run({ ok: true, id: "x", recipientId: "r" });
    await run(fail("rate"));
    await run(fail("window"));
    await run(fail("gone"));
    await run(fail("duplicate"));
    told();
  });

  it("tells a connection that stops, only when it stops", async () => {
    await run(fail("token"));
    told("connection facebook token");
    await run(fail("token"), {}, { pausedReason: "token" });
    told();
  });

  it("writes the same when the notice throws", async () => {
    h.reportFault.mockImplementation(() => {
      throw new Error("broken");
    });
    await run(fail("too_long"));
    expect(h.fn("outboxJob.update")).toHaveBeenCalledWith({ where: { id: "j1" }, data: { status: "FAILED", attempts: { increment: 1 }, lastError: "too_long" } });
  });

  it("tells rule runs and chat runs that were cut off, and nothing when there are none", async () => {
    await settleRuleRuns();
    await settleChatRuns("th", "ckb");
    told();
    answer("ruleRun.updateMany", { count: 3 });
    answer("chatRun.updateMany", { count: 1 });
    await settleRuleRuns();
    await settleChatRuns("th", "ckb");
    told("rule stale", "chat run cut off");
  });

  it("tells a comment batch's failed parts once, not the ones a platform's rule stopped", async () => {
    const send = async (error: string | null) => {
      answer("commentBatch.findMany", [{ id: "b1" }]);
      answer("commentBatch.updateMany", { count: 1 });
      answer("commentBatch.findUnique", { id: "b1", tenantId: "t1", platform: "FB", rateHits: 0, source: "chat", items: [{ comment: "c1", publicText: "hi" }, { comment: "c2", publicText: "hi" }] });
      const deps = { now: () => 0, sleep: async () => undefined, publicHandled: async () => false, sendPublic: async () => (error ? { ok: false, error } : { ok: true }) } as unknown as BatchDeps;
      await runCommentBatches({ deadline: 1_000_000, deps });
    };
    await send("something broke");
    expect(h.reportFault.mock.calls[0][0]).toMatchObject({ n: 2, tenantId: "t1" });
    told("comments failed");
    await send(null);
    told();
  });
});

describe("the chat and MCP", () => {
  const change = async (name: string, execute: () => Promise<unknown>) => {
    const args = {};
    answer("chatRun.update", { id: "run", threadId: "th", tool: name, risk: "settings", args, result: null });
    const tool = { name, schema: z.object({}), execute, permission: "publish", kinds: ["shop"], risk: "settings" };
    return executeClaimedRun({
      run: { id: "run", threadId: "th", tool: name, args, argsHash: argsHashOf(args), card: null } as never,
      tool: tool as never,
      actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" },
      attachments: [],
      review: false,
      deadline: Date.now() + 30_000,
      how: "CONFIRMED",
    });
  };
  const no = (text: string) => async () => ({ ok: false, text });

  it("tells a change that did not work", async () => {
    const done = await change("set_shop_location", no("The platform did not take it."));
    expect(done.ok).toBe(false);
    told("chat set_shop_location failed");
  });

  it("tells a change that ran out of time", async () => {
    await change("set_shop_location", async () => {
      throw Object.assign(new Error("slow"), { name: "TimeoutError" });
    });
    told("chat set_shop_location timeout");
  });

  it("is silent on the window, on the day's cap and on a post the publish core already told", async () => {
    await change("send_message", no(en.errors.window24h));
    await change("post_now", no("Failed to publish."));
    h.takeDaily.mockResolvedValue(0);
    await change("set_shop_location", no("never run"));
    told();
  });

  it("tells an MCP call that failed, errored or is in doubt, once", async () => {
    const ctx = { auth: { kind: "key", id: "k", tenantId: "t1", userId: "u1" } } as never;
    await audit(ctx, "send_message", "outbound", false, { reason: "failed" });
    await audit(ctx, "post_now", "public", false, { reason: "unknown" });
    await audit(ctx, "post_tiktok", "public", false, { reason: "error" });
    told("mcp send_message failed", "mcp post_now unknown", "mcp post_tiktok error");
    await audit(ctx, "send_message", "outbound", true, {});
    await audit(ctx, "send_message", "outbound", false, { reason: "refused" });
    await audit(ctx, "send_message", "outbound", false, { reason: "limit" });
    await audit(ctx, "post_now", "public", false, { reason: "failed", told: true });
    told();
  });
});

describe("pictures, videos, WhatsApp, connections", () => {
  it("tells a picture that failed, not one moderation blocked", async () => {
    answer("studioAsset.findUnique", { tenantId: "t1", priceIqd: 500 });
    answer("studioAsset.updateMany", { count: 1 });
    await failAsset("a", "FAILED", "raw words of the provider");
    told("picture failed");
    await failAsset("a", "BLOCKED", "blocked");
    answer("studioAsset.updateMany", { count: 0 });
    await failAsset("a", "FAILED", "again");
    told();
  });

  it("tells a video edit on its last try, not the person's own file", async () => {
    const report = async (body: Record<string, unknown>, tries: number) => {
      answer("videoEdit.findUnique", { id: "v", tenantId: "t1", status: "RUNNING", tries, aiChunks: 0, createdAt: new Date() });
      answer("videoEdit.updateMany", { count: 1 });
      await reportEdit("v", body);
    };
    await report({ code: "failed" }, 2);
    told("video edit failed");
    await report({ code: "failed" }, 1);
    told();
  });

  it("tells a WhatsApp message that was not delivered, once, not the window", async () => {
    answer("conversationMessage.findFirst", { id: "m", store: { tenantId: "t1" } });
    const event = { kind: "status" as const, messageId: "w", status: "failed", errorCode: 131053, errorText: "Media upload error", at: null, billable: null, pricingCategory: null };
    await recordStatus("s1", event as never);
    told("whatsapp delivery other");
    await recordStatus("s1", { ...event, errorCode: 131047 } as never);
    await recordStatus("s1", { ...event, status: "delivered" } as never);
    answer("waMessageStatus.findUnique", { status: "failed" });
    await recordStatus("s1", event as never);
    told();
  });

  it("tells an Instagram token that could not be renewed", async () => {
    answer("oAuthCredential.findMany", [{ id: "c", tenantId: "t1", providerAccountId: "ig", tokenEncrypted: "x", expiresAt: new Date() }]);
    h.decrypt.mockImplementation(() => {
      throw new Error("bad");
    });
    await igUpkeep();
    told("connection instagram refresh");
  });
});

describe("payments", () => {
  const invoice = { id: "i", tenantId: "t1", status: "PENDING", amountIqd: 1000, env: "test", lastError: null as string | null };

  it("tells a check of ours or the provider's that fails, never an unpaid invoice", async () => {
    answer("invoice.findUnique", invoice);
    h.getLink.mockResolvedValue({ status: "Pending" });
    await confirmInvoice("i");
    told();
    h.getLink.mockResolvedValue(null);
    await confirmInvoice("i");
    told("payment check unreachable");
    h.getLink.mockResolvedValue({ status: "Complete", total: 5 });
    await confirmInvoice("i");
    told("payment amount mismatch");
    answer("invoice.findUnique", { ...invoice, lastError: "amount mismatch: 5" });
    await confirmInvoice("i");
    told();
  });

  it("tells a webhook whose signature does not fit", async () => {
    answer("invoice.findUnique", { id: "i", webhookSecret: "test" });
    h.signature.mockReturnValue(false);
    const res = await waylPost(new Request("http://localhost/api/billing/wayl", { method: "POST", body: JSON.stringify({ referenceId: "i" }), headers: { "x-wayl-signature-256": "no" } }));
    expect(res.status).toBe(401);
    told("payment webhook signature");
  });
});

// The sources that need a whole clock or a platform to drive: each still has its own call.
// Each call that tells a fault, file by file. A call taken away, or one added without a line here, fails.
describe("every source is wired", () => {
  it.each<[string, string[]]>([
    ["src/app/api/billing/wayl/route.ts", ['noteFault("payment", "webhook signature")']],
    ["src/app/api/cron/ad-jobs/[id]/route.ts", ['noteFault("video", "render"']],
    ["src/app/api/cron/billing/route.ts", ['noteFault("cron", "renewal reminders")', 'noteFault("cron", "test codes")', 'noteFault("cron", "ai room")', 'noteFault("cron", "youtube upkeep")', 'noteFault("cron", "instagram upkeep")', 'noteFault("cron", "tiktok upkeep")', 'noteFault("cron", "audiences")', 'noteFault("cron", "chat cleanup")', 'noteFault("cron", "rule log cleanup")', 'noteFault("cron", "mcp cleanup")', 'noteFault("cron", "invite cleanup")', 'noteFault("cron", "state cleanup")', 'noteFault("cron", "partner earnings")']],
    ["src/app/api/cron/scheduled/route.ts", ['noteFault("scheduled", "not run"', 'noteFault("cron", "ad videos")', 'noteFault("cron", "instagram finishing")', 'noteFault("cron", "studio pictures")', 'noteFault("cron", "comment batches")', 'noteFault("cron", "half paid mail")', 'noteFault("scheduled", "cut off"', 'noteFault("scheduled", "turn threw"', 'noteFault("cron", "chat jobs")']],
    ["src/lib/advideo/auto.ts", ['noteFault("video", "posting cut off"', 'noteFault("video", "stuck"']],
    ["src/lib/advideo/publish.ts", ['noteFault("video", "post refused"']],
    ["src/lib/billing/invoices.ts", ['noteFault("payment", "check unreachable"', 'noteFault("payment", "amount mismatch"', 'noteFault("payment", "paid not applied"', 'noteFault("payment", "paid after cancel"']],
    ["src/lib/chat/confirm.ts", ['noteFault("chat", `${tool.name} timeout`', 'noteFault("chat", `${tool.name} failed`']],
    ["src/lib/chat/store.ts", ['noteFault("chat", "run cut off"']],
    ["src/lib/comments/batch.ts", ['noteFault("comments", r', 'noteFault("comments", "batch threw")']],
    ["src/lib/mcp/tools/write-support.ts", ['noteFault("mcp", `${tool} ${extra.reason}`']],
    ["src/lib/merchant/publish-core.ts", ['noteFault("publish", publishDetail(r.target, r.error)']],
    ["src/lib/merchant/scheduled-run.ts", ['noteFault("scheduled", "publish threw"']],
    ["src/lib/orders/notice.ts", ['noteFault("notice", `whatsapp ${reason}`']],
    ["src/lib/publishers/ig-upkeep.ts", ['noteFault("connection", "instagram refresh"']],
    ["src/lib/publishers/instagram-finish.ts", ['noteFault("publish", publishDetail("IG", lastError)']],
    ["src/lib/publishers/youtube-upkeep.ts", ['noteFault("connection", "youtube revoked"']],
    ["src/lib/shop/autopilot.ts", ['noteFault("publish", "autopilot refused"', 'noteFault("publish", "autopilot telegram refused"']],
    ["src/lib/shop/outbox.ts", ['noteFault("outbox", `${job.kind} ${why}`', 'noteFault("connection", `${placeWord(platform)} token`']],
    ["src/lib/shop/rules/db.ts", ['noteFault("rule", "stale"']],
    ["src/lib/shop/rules/pipeline-hook.ts", ['noteFault("rule", "no job"']],
    ["src/lib/studio/jobs.ts", ['noteFault("picture", "failed"', 'noteFault("picture", "text not drawn")']],
    ["src/lib/telegram/order-notice.ts", ['noteFault("notice", `telegram ${reason}`']],
    ["src/lib/telegram/tick.ts", ['noteFault("connection", "telegram revoked"']],
    ["src/lib/videoedit/queue.ts", ['noteFault("video", "edit timeout"', 'noteFault("video", "edit failed"']],
    ["src/lib/whatsapp/status.ts", ['noteFault("whatsapp", `delivery ${classifyMetaError(400, { error: { code: ev.errorCode ?? undefined } })}`']],
  ])("%s", (file, calls) => {
    const source = readFileSync(path.resolve(__dirname, "../..", file), "utf8");
    expect(source.split("noteFault(").length - 1).toBe(calls.length);
    for (const call of calls) expect(source.split(call).length - 1, call).toBe(calls.filter((c) => c === call).length);
  });
});
