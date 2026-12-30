import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A post that failed anywhere stays visible: the platform, the true reason in plain words and what to do.

const db = vi.hoisted(() => ({
  scheduledPost: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  auditLog: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  membership: { findMany: vi.fn() },
  igPending: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  store: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  product: { findMany: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
}));
const push = vi.hoisted(() => vi.fn());
const publish = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/push/send", () => ({ sendPush: push }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({
  currentWorkspace: async () => ({ id: "t1", role: "OWNER" }),
  requireWorkspace: async () => ({ id: "t1", role: "OWNER" }),
  loadConnections: async () => ({ META_FACEBOOK: {}, META_INSTAGRAM: {} }),
}));
vi.mock("@/lib/publishers/instagram", async (orig) => ({ ...(await orig<typeof import("@/lib/publishers/instagram")>()), getIgCred: async () => ({ id: "c", igUserId: "123", token: "token", expiresAt: null }) }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: async () => ({ data: { text: "Nice" } }) }));
vi.mock("@/lib/merchant/caption", async (original) => ({ ...(await original<object>()), isJpegPath: () => true, isOwnBlobUrl: () => true }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: publish }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ hours: [], cities: [], products: [] }) }));
vi.mock("@/lib/shop/profile", () => ({ hasLinkOrPhone: () => false, loadProfile: async () => null, profileLines: () => [] }));
vi.mock("@/lib/shop/state", () => ({
  loadShopState: async () => ({ store: { id: "s1", autoMode: "PUBLISH", autoDraft: page.draft }, stores: [], usage: { plan: "MERCHANT", aiPlan: null } }),
}));
vi.mock("@/lib/shop/store-labels", () => ({ storeChoices: async () => [] }));
vi.mock("@/app/app/automation/store-view", () => ({ storeView: () => ({}) }));
vi.mock("@/lib/studio/ready", () => ({ studioReadyFor: () => false }));
vi.mock("@/app/app/autopilot/autopilot-client", () => ({ AutopilotClient: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/upload-client", () => ({ upload: async () => ({ url: "", pathname: "" }) }));
vi.mock("@/app/app/actions", () => ({ publishAction: async () => undefined, suggestCaptionAction: async () => undefined, tiktokContextAction: async () => undefined, tiktokStatusAction: async () => undefined }));
vi.mock("@/app/app/publish/hashtags-action", () => ({ postAdviceAction: async () => undefined, suggestHashtagsAction: async () => undefined }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: async () => undefined }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: async () => undefined, removeRefAction: async () => undefined, videoJobStatusAction: async () => null }));

const page = vi.hoisted(() => ({ draft: null as unknown }));

import AutopilotPage from "@/app/app/autopilot/page";
import { friendlyError } from "@/app/app/format";
import { readDraft, writeDraft } from "@/app/app/publish/draft";
import { PublishClient } from "@/app/app/publish/publish-client";
import { dismissScheduledAction, listScheduled } from "@/app/app/publish/schedule-actions";
import { LangProvider } from "@/lib/i18n/client";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { failureReason } from "@/lib/merchant/post-reason";
import { finishPendingInstagram } from "@/lib/publishers/instagram-finish";
import { runShopAutopilot } from "@/lib/shop/autopilot";

const META = 'Facebook publish 400: {"code":100,"error_subcode":1,"message":"Invalid parameter","error_user_msg":"The link is not allowed';

beforeEach(() => {
  vi.clearAllMocks();
  for (const table of Object.values(db)) for (const f of Object.values(table)) f.mockResolvedValue(null);
  db.scheduledPost.findMany.mockResolvedValue([]);
  db.auditLog.findMany.mockResolvedValue([]);
  db.membership.findMany.mockResolvedValue([{ userId: "u1" }]);
  db.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  page.draft = null;
});
afterEach(() => vi.unstubAllGlobals());

describe("why a post did not go out", () => {
  const w = POSTS_WORDS.en;

  it("is plain words with what to do, never the platform's raw answer", () => {
    expect(failureReason("FB", META, "en")).toBe(w.refused("Facebook", "The link is not allowed"));
    expect(failureReason("IG", "Instagram publish quota reached (50/50 per 24h)", "en")).toBe(w.limit("Instagram"));
    expect(failureReason("FB", "Facebook Page not connected (or token expired — reconnect)", "en")).toBe(w.reconnect("Facebook"));
    expect(failureReason("IG", "container status ERROR", "en")).toBe(w.file("Instagram"));
    expect(failureReason("IG", "no answer from media_publish", "ckb")).toBe(POSTS_WORDS.ckb.maybe(ckb.platform.IG));
  });

  it("keeps a sentence that already says what is wrong", () => {
    expect(failureReason("FB", "A Facebook Reel needs a vertical video.", "en")).toBe("A Facebook Reel needs a vertical video.");
    expect(failureReason("YT", en.actions.publish.ytDayLimit(30), "en")).toBe(en.actions.publish.ytDayLimit(30));
    expect(failureReason("FB", ckb.publish.blockPickAccount, "ckb")).toBe(ckb.publish.blockPickAccount);
  });

  it("is never the reply-window sentence for the publish quota or the ten-minute rule", () => {
    expect(friendlyError("Instagram publish quota reached (50/50 per 24h)", en)).toBe(w.limit("Instagram"));
    expect(friendlyError(en.actions.publish.tooSoon, en)).toBe(en.actions.publish.tooSoon);
    expect(friendlyError("(#10) This message is sent outside of allowed window.", en)).toBe(en.errors.window24h);
    expect(friendlyError("Outside Messenger's 24-hour reply window — only within 24h.", en)).toBe(en.errors.window24h);
  });
});

const partRow = {
  id: "p1",
  runAt: new Date("2026-12-29T10:00:00Z"),
  input: { caption: "Shoes", targets: ["FB", "IG"] },
  status: "DONE",
  lastError: "IG: Instagram publish quota reached (50/50 per 24h)",
  result: [
    { target: "FB", ok: true },
    { target: "IG", ok: false, accountName: "my_ig", error: "Instagram publish quota reached (50/50 per 24h)" },
  ],
};

describe("the Publish screen's list", () => {
  const rows = () => {
    db.scheduledPost.findMany.mockImplementation(async (a: { where: { status: unknown } }) =>
      a.where.status === "DONE" ? [partRow, { ...partRow, id: "note", result: [{ target: "IG", ok: false, pending: true }] }] : [],
    );
    db.auditLog.findMany.mockResolvedValue([{ id: "a1", createdAt: new Date("2026-12-30T08:00:00Z"), metadata: { error: "container status ERROR" } }]);
  };

  it("keeps a partly posted post and a video Instagram gave up on, with the platform and the reason", async () => {
    rows();
    const list = await listScheduled({ failures: true });
    expect(list.map((r) => [r.id, r.status])).toEqual([["p1", "PARTLY"], ["a1", "LATE"]]);
    const html = renderToStaticMarkup(
      createElement(LangProvider, {
        lang: "en",
        children: createElement(PublishClient, {
          workspaceId: "w1",
          products: [],
          scheduled: list,
          accounts: { FB: "Newest Page", IG: "my_ig", TT: null, YT: null, TG: null },
          accountLists: { FB: [{ id: "f1", name: "Oldest Page" }, { id: "f2", name: "Newest Page" }], IG: [{ id: "i1", name: "my_ig" }], TT: [], YT: [], TG: [] },
        } as never),
      } as never),
    );
    expect(html).toContain(POSTS_WORDS.en.partly);
    expect(html).toContain(POSTS_WORDS.en.limit("Instagram"));
    expect(html).toContain(POSTS_WORDS.en.file("Instagram"));
    // The row names the account that is ticked, not the one connected last.
    expect(html).toContain("<small>Oldest Page</small>");
  });

  it("asks nothing more where only the queue is wanted", async () => {
    rows();
    expect(await listScheduled()).toEqual([]);
    expect(db.auditLog.findMany).not.toHaveBeenCalled();
  });

  it("dismissing a partly posted post keeps it DONE and drops only its note", async () => {
    db.scheduledPost.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    expect(await dismissScheduledAction("p1")).toEqual({ ok: true });
    expect(db.scheduledPost.updateMany).toHaveBeenLastCalledWith({ where: { id: "p1", tenantId: "t1", status: "DONE", lastError: { not: null } }, data: { lastError: null } });
  });
});

describe("a parked Instagram video that fails later", () => {
  const run = async () => {
    db.igPending.findMany.mockResolvedValue([{ id: "r1", tenantId: "t1", igUserId: "123", containerId: "c1", createdAt: new Date(), tries: 0 }]);
    db.igPending.updateMany.mockResolvedValue({ count: 1 });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status_code: "ERROR" })));
    await finishPendingInstagram();
  };

  it("is pushed to the owner when no scheduled post speaks for it", async () => {
    await run();
    expect(push).toHaveBeenCalledWith("u1", expect.objectContaining({ body: POSTS_WORDS.en.file("Instagram"), url: "/app/publish" }), { tenantId: "t1" });
    expect(db.auditLog.create.mock.calls[0][0].data.metadata).toMatchObject({ unheld: true });
  });

  it("is left to the scheduled post that waits for it", async () => {
    db.scheduledPost.findFirst.mockResolvedValue({ id: "s1" });
    await run();
    expect(push).not.toHaveBeenCalled();
    expect(db.auditLog.create.mock.calls[0][0].data.metadata).not.toHaveProperty("unheld");
  });

  it("is not pushed twice within an hour", async () => {
    db.auditLog.findFirst.mockResolvedValue({ id: "earlier" });
    await run();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("the autopilot", () => {
  const now = Date.now() - (Date.now() % 86_400_000) + 17 * 3_600_000;
  const store = { id: "s1", tenantId: "t1", plan: "MERCHANT", autoMode: "PUBLISH", autoPerDay: 1, autoLastAt: null, fbPageId: "fb1", igUserId: null, autoDraft: null };
  const product = { id: "p1", name: "Dress", description: null, photos: ["https://x.test/a.jpg"], autoPostedAt: null, variants: [] };
  const saved = () => db.store.update.mock.calls.at(-1)![0].data.autoDraft;

  beforeEach(() => {
    db.store.findMany.mockResolvedValue([store]);
    db.store.updateMany.mockResolvedValue({ count: 1 });
    db.product.findMany.mockResolvedValue([product]);
  });

  it("keeps what did not go out and pushes it", async () => {
    publish.mockResolvedValue([{ target: "FB", ok: false, error: "Facebook Page not connected (or token expired — reconnect)" }]);
    expect(await runShopAutopilot(now)).toEqual({ failed: 1 });
    expect(saved()).toMatchObject({ productId: "p1", failed: [{ target: "FB", error: expect.stringContaining("not connected") }] });
    expect(push).toHaveBeenCalledWith("u1", expect.objectContaining({ body: POSTS_WORDS.en.reconnect("Facebook") }), { tenantId: "t1" });
  });

  it("says why a turn made no post", async () => {
    db.product.findMany.mockResolvedValue([{ ...product, photos: [] }]);
    expect(await runShopAutopilot(now)).toEqual({ skipped: 1 });
    expect(saved().skipped.why).toBe("noPhoto");
  });

  const problem = async () => ((await AutopilotPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ problem: string[] }>).props.problem;

  it("shows both on the Auto posts screen", async () => {
    page.draft = { failed: [{ target: "FB", error: "Facebook Page not connected" }] };
    expect(await problem()).toEqual([POSTS_WORDS.en.autoNotPosted, `Facebook: ${POSTS_WORDS.en.reconnect("Facebook")}`]);
    page.draft = { skipped: { why: "noStock", at: "2026-12-30T10:00:00Z" } };
    expect((await problem())[0]).toContain("out of stock");
  });
});

describe("leaving Publish", () => {
  it("keeps the YouTube title, description, privacy, audience and the chosen accounts", () => {
    const data = new Map<string, string>();
    const s = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const draft = {
      caption: "hi",
      media: null,
      targets: ["YT" as const],
      productId: "",
      mode: "now" as const,
      runAtLocal: "",
      accounts: { FB: ["f2"] },
      youtube: { title: "My title", description: "About", privacy: "unlisted" as const, madeForKids: false },
      savedAt: Date.now(),
    };
    writeDraft(s, "w1", draft);
    expect(readDraft(s, "w1")).toEqual(draft);
  });
});
