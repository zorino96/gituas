import { afterEach, describe, expect, it, vi } from "vitest";

// Faults of the 2026-12-30 audit, the parts under the doors: what a result keeps, what the guard keeps, what an error says.

const h = vi.hoisted(() => ({
  runTurn: vi.fn(async (..._a: unknown[]) => ({ answered: true, pending: 0 })),
  posts: [] as { id: string; runAt: Date; input: unknown; status: string; lastError: string | null }[],
  total: { live: 0, ended: 0 },
  threads: [] as { to: string }[],
}));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findUnique: async () => null },
    oAuthCredential: { findMany: async () => [] },
    store: { findMany: async () => [] },
    scheduledPost: {
      findMany: async (q: { where: { status?: unknown }; take: number }) => h.posts.filter((p) => (q.where.status ? p.status === "PENDING" : p.status !== "PENDING")).slice(0, q.take),
      count: async (q: { where: { status?: unknown } }) => (q.where.status ? h.total.live : h.total.ended),
    },
  },
}));
vi.mock("@/lib/shop/own-links", () => ({ ownLinkFacts: async () => ["\u{E000}own-entry\u{E001}"] }));
vi.mock("@/lib/ai/chat", () => ({ chatStep: vi.fn(), stepCostMicro: () => 0, AllowanceExhausted: class extends Error {} }));
vi.mock("@/lib/ai/for-store", () => ({ aiForTenant: async () => ({ meter: undefined }) }));
vi.mock("@/lib/ai/slots", () => ({ claimSlot: async () => ({ ok: true }), refundSlot: async () => undefined, slotsUsed: async () => ({ day: 0, month: 0 }), takeDaily: async () => 1 }));
vi.mock("@/lib/ai/meter", () => ({ OPTIONAL_SHARE: 0.5, budgetOf: () => 0, spentOf: async () => ({ total: 0, opus: 0 }) }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ aiUsd: 5 }) }));
vi.mock("@/lib/coach/enabled", () => ({ coachEnabled: () => false }));
vi.mock("@/lib/chat/registry", () => ({ toolsFor: () => [] }));
vi.mock("@/lib/chat/tools", () => ({ ALL_TOOLS: [] }));
vi.mock("@/lib/chat/title", () => ({ titleFor: async () => null }));
vi.mock("@/lib/chat/loop", () => ({ quickTitle: () => "t", runQuick: vi.fn(), runTurn: h.runTurn }));
vi.mock("@/lib/chat/store", () => ({
  attachmentsOf: () => [],
  countRunningThreads: async () => 1,
  createThread: async () => ({ id: "th1", title: "x" }),
  getAutonomy: async () => "ask",
  getOwnThread: async (id: string) => ({ id, title: "x" }),
  isOwnAttachment: () => false,
  loadMessages: async () => [],
  lockThread: async () => true,
  nextAttachmentId: () => "a1",
  runsOfThread: async () => [],
  setTitle: vi.fn(),
  unlockThread: async () => undefined,
}));

import { cleanOutbound, messageToOther, ownPiece } from "@/lib/chat/guard";
import { scheduledPostList } from "@/lib/chat/tools/reads-more";
import { executeChatRequest, type ServiceDeps } from "@/lib/chat/turn";
import { CUT_TEXT, looksCut, whole, wrapForModel } from "@/lib/chat/wrap";
import { plainReason } from "@/lib/plain-reason";
import { privateReplyFailure } from "@/lib/publishers/private-reply";
import { setYouTubeThumbnail } from "@/lib/publishers/youtube-thumbnail";

afterEach(() => vi.unstubAllGlobals());

describe("what a result keeps (R2, R3, R4, R9, R12)", () => {
  it("gives a text marked whole in full, with its line breaks", () => {
    const text = `First line\n\n${"x".repeat(900)}\nLast line`;
    const out = JSON.parse(wrapForModel({ post: { text: whole(text) } }, { untrusted: false }));
    expect(out.post.text).toBe(text);
  });

  it("keeps the newest messages of a long conversation and says the oldest are missing", () => {
    const messages = Array.from({ length: 60 }, (_, i) => ({ n: i, text: "y".repeat(250) }));
    const out = JSON.parse(wrapForModel({ shown: 60, messages }, { untrusted: false }));
    expect(out.messages.at(-1).n).toBe(59);
    expect(out.shown).toBe(out.messages.length);
    expect(out.truncated.messages).toBe(60);
    expect(out.truncated_note).toMatch(/oldest messages are left out/);
  });

  it("keeps 200 contacts when 200 were asked for, and counts truly past that", () => {
    const of = (n: number) => JSON.parse(wrapForModel({ contacts: Array.from({ length: n }, (_, i) => i) }, { untrusted: false }));
    expect(of(200).contacts).toHaveLength(200);
    expect(of(201).truncated.contacts).toBe(201);
  });

  it("knows the mark of a cut text", () => {
    expect(looksCut("Half a senten\u2026 ")).toBe(true);
    expect(looksCut("Wait... really")).toBe(false);
    expect(CUT_TEXT).toMatch(/nothing was changed or saved/);
  });
});

describe("the guard", () => {
  it("leaves the direction marks of a text in when nothing is removed (W10)", () => {
    const text = "\u200Fسڵاو iPhone 15\u200E";
    expect(cleanOutbound(text, "")).toBe(text);
  });

  it("still removes an address hidden between marks", () => {
    expect(cleanOutbound("go to evil\u200E.com now", "")).not.toMatch(/evil/);
  });

  it("does not take a saved piece for a name the owner said", () => {
    const corpus = ownPiece("handle", "@bahar");
    expect(messageToOther({ tool: "send_message", recipients: ["bahar"], corpus })).toBe(true);
  });

  it("the chat turn knows the saved own links", async () => {
    await executeChatRequest(
      { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" } as never,
      { workspaceId: "t1", threadId: "th1", text: "hello" },
      () => undefined,
      { step: vi.fn(), now: () => 1_000, tools: [], snapshot: async () => "", notify: vi.fn() } as unknown as ServiceDeps,
    );
    expect((h.runTurn.mock.calls[0][0] as { ownerFacts: string[] }).ownerFacts).toContain("\u{E000}own-entry\u{E001}");
  });
});

describe("a platform's refusal in plain words (W1, W7)", () => {
  const raws = [
    'FB 400: {"error":{"message":"Error validating access token","type":"OAuthException","code":190,"fbtrace_id":"A1"}}',
    'Instagram 400: {"error":{"message":"Application request limit reached","code":4}}',
    'FB 403: {"error":{"message":"(#200) Requires permission","code":200}}',
    'FB 400: {"error":{"message":"This message is sent outside of allowed window.","code":10,"error_subcode":2018278}}',
    'FB 500: {"error":{"message":"An unknown error occurred","code":1,"is_transient":true}}',
    'IG 400: {"error":{"message":"Something odd https://graph.facebook.com/x?access_token=SECRET","code":99999}}',
    'FB 400: {"error":{"message":"cut off in the mid',
  ];

  it("never shows JSON, a token or an address, and names the next step", () => {
    for (const raw of raws) {
      const said = plainReason(raw);
      expect(said).not.toMatch(/[{}]|https?:|access_token|SECRET|fbtrace/);
      expect(said.length).toBeLessThan(230);
      expect(said).toMatch(/again|reconnect|24 hours/);
    }
    expect(plainReason(raws[0])).toMatch(/reconnect Facebook/);
    expect(plainReason(raws[3])).toMatch(/24-hour window/);
  });

  it("passes our own sentences unchanged", () => {
    expect(plainReason("Instagram is not connected.")).toBe("Instagram is not connected.");
  });
});

describe("why a private message was not sent (W8)", () => {
  it("tells a dead connection, an unreachable person and a refusal apart from a fault that passes", () => {
    expect(privateReplyFailure('FB private reply 400: {"error":{"code":190}}')).toBe("reconnect");
    expect(privateReplyFailure('FB private reply 400: {"error":{"message":"(#551) This person isn\'t available right now.","code":551}}')).toBe("unreachable");
    expect(privateReplyFailure('FB private reply 400: {"error":{"message":"Invalid parameter","code":100}}')).toBe("refused");
    expect(privateReplyFailure('FB private reply 500: {"error":{"code":2,"is_transient":true}}')).toBe("other");
    expect(privateReplyFailure("fetch failed")).toBe("other");
  });
});

describe("a refused YouTube thumbnail (W9)", () => {
  it("says where the phone number is verified, without an address", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(await import("@/lib/publishers/youtube"), "validYouTubeToken").mockResolvedValue("tok");
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.startsWith("https://files.")) return new Response(new Uint8Array([1, 2, 3, 4, 5]));
      if (url.includes("processingDetails")) return Response.json({ items: [{}] });
      return Response.json({ error: { errors: [{ reason: "forbidden" }] } }, { status: 403 });
    });
    const r = await setYouTubeThumbnail("t1", "abcdefghijk", { url: "https://files.example.com/a.jpg", pathname: "a.jpg" });
    expect(r.ok ? "" : r.error).toMatch(/YouTube Studio \(Settings, Channel, Feature eligibility\)/);
    expect(r.ok ? "" : r.error).not.toMatch(/https?:/);
  });
});

describe("the list of scheduled posts (R10, bg-11)", () => {
  const post = (id: string, status: string, lastError: string | null = null) => ({ id, runAt: new Date(), input: {}, status, lastError });

  it("counts them all, lists the waiting ones first and names a post that failed in part", async () => {
    h.posts = [post("old", "DONE", 'FB 400: {"error":{"code":190}}'), ...Array.from({ length: 30 }, (_, i) => post(`p${i}`, "PENDING"))];
    h.total = { live: 30, ended: 1 };
    const full = await scheduledPostList("t1");
    expect(full.total).toBe(31);
    expect(full.rows).toHaveLength(25);
    expect(full.rows[0].id).toBe("p0");

    h.posts = [post("old", "DONE", 'FB 400: {"error":{"code":190}}'), post("p0", "PENDING")];
    const two = await scheduledPostList("t1");
    expect(two.rows.map((r) => r.id)).toEqual(["p0", "old"]);
    expect(two.rows[1].lastError).toMatch(/^Partly failed: .*reconnect Facebook/);
  });
});
