import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// One fake AuditLog table: "app.publish" rows come from the test, and a
// "app.tiktok_post_live" row appears once recordTikTokPostLive has created it.
const m = vi.hoisted(() => ({
  publishRows: [] as Array<{ publishId: string; target: string }>,
  live: null as null | { publishId: string; postId: string; url: string | null },
  create: vi.fn(async (a: { data: { action: string; metadata: { publishId: string; postId: string; url: string | null } } }) => {
    if (a.data.action === "app.tiktok_post_live") m.live = { publishId: a.data.metadata.publishId, postId: a.data.metadata.postId, url: a.data.metadata.url };
    return {};
  }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: {
      findFirst: vi.fn(async (args: { where: { action: string; AND?: Array<{ metadata: { path: string[]; equals: string } }> } }) => {
        if (args.where.action === "app.publish") {
          const id = args.where.AND?.[0]?.metadata.equals;
          const row = m.publishRows.find((r) => r.publishId === id);
          return row ? { id: "a1" } : null;
        }
        if (args.where.action === "app.tiktok_post_live") {
          return m.live ? { metadata: { publishId: m.live.publishId, postId: m.live.postId, url: m.live.url } } : null;
        }
        return null;
      }),
      create: m.create,
      findMany: vi.fn(async () => [
        { createdAt: new Date("2026-12-05T10:00:00Z"), metadata: { target: "TT", publishId: "pub-b" } },
        { createdAt: new Date("2026-12-04T10:00:00Z"), metadata: { target: "TT" } },
        { createdAt: new Date("2026-12-03T10:00:00Z"), metadata: null },
      ]),
    },
    oAuthCredential: { findFirst: vi.fn(async () => ({ tokenEncrypted: "enc:T", expiresAt: null })) },
  },
}));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s.replace(/^enc:/, ""), vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/oauth/account-scope", () => ({ accountWhere: () => ({}) }));

import { getTikTokPublishStatus } from "@/lib/publishers/tiktok";
import { parseJsonQuotingIds, parseTikTokStatus, recentTikTokPublishes, recordTikTokPostLive, summarizeCreatorInfo, tiktokPostUrl } from "@/lib/publishers/tiktok-status";

beforeEach(() => {
  m.publishRows = [];
  m.live = null;
  m.create.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// A 19-digit id is written as text: a JS number literal would already have lost digits.
const BIG_ID = "7123456789012345678";

describe("TikTok post id is kept exact", () => {
  it("parseJsonQuotingIds keeps the whole 19-digit id", () => {
    const j = parseJsonQuotingIds(`{"error":{"code":"ok"},"data":{"status":"PUBLISH_COMPLETE","publicly_available_post_id":[${BIG_ID}]}}`);
    expect(parseTikTokStatus(j).publiclyAvailablePostId).toBe(BIG_ID);
  });

  it("returns null for a body that is not JSON (a 502 page)", () => {
    expect(parseJsonQuotingIds("<html>Bad gateway</html>")).toBeNull();
  });
});

describe("parseTikTokStatus", () => {
  it("reads the misspelled publicaly_ key too", () => {
    const r = parseTikTokStatus({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: ["42"] } });
    expect(r).toEqual({ status: "PUBLISH_COMPLETE", failReason: undefined, publiclyAvailablePostId: "42" });
  });

  it("no id yet while processing", () => {
    expect(parseTikTokStatus({ data: { status: "PROCESSING_UPLOAD" } }).publiclyAvailablePostId).toBeUndefined();
  });

  it("missing status reads as UNKNOWN and an empty fail_reason is no reason", () => {
    expect(parseTikTokStatus({ data: { fail_reason: "" } })).toEqual({ status: "UNKNOWN", failReason: undefined, publiclyAvailablePostId: undefined });
  });

  it("keeps a failure reason", () => {
    expect(parseTikTokStatus({ data: { status: "FAILED", fail_reason: "video_pull_failed" } }).failReason).toBe("video_pull_failed");
  });

  it("ignores an id that is not all digits", () => {
    expect(parseTikTokStatus({ data: { publicly_available_post_id: ["abc"] } }).publiclyAvailablePostId).toBeUndefined();
  });
});

describe("tiktokPostUrl", () => {
  it("builds the public link from username and id", () => {
    expect(tiktokPostUrl("shop_erbil", BIG_ID)).toBe(`https://www.tiktok.com/@shop_erbil/video/${BIG_ID}`);
  });

  it("drops a leading @ on the username", () => {
    expect(tiktokPostUrl("@shop.erbil", "123456")).toBe("https://www.tiktok.com/@shop.erbil/video/123456");
  });

  it("refuses an odd username, a non-numeric id, or a missing part", () => {
    expect(tiktokPostUrl("bad name/../x", "123456")).toBeNull();
    expect(tiktokPostUrl("a", "123456")).toBeNull();
    expect(tiktokPostUrl("shop", "12ab56")).toBeNull();
    expect(tiktokPostUrl(null, "123456")).toBeNull();
    expect(tiktokPostUrl("shop", undefined)).toBeNull();
  });
});

describe("summarizeCreatorInfo", () => {
  it("maps privacy options, max duration and the switched-off flags", () => {
    expect(
      summarizeCreatorInfo({
        privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE", 5],
        max_video_post_duration_sec: 600,
        comment_disabled: true,
        duet_disabled: false,
        stitch_disabled: "yes",
        creator_username: " @shop_erbil ",
      }),
    ).toEqual({
      privacyOptions: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"],
      maxDurationSec: 600,
      commentDisabled: true,
      duetDisabled: false,
      stitchDisabled: false,
      username: "shop_erbil",
    });
  });

  it("no duration or username when TikTok sent none", () => {
    const r = summarizeCreatorInfo({ max_video_post_duration_sec: 0 });
    expect(r.maxDurationSec).toBeNull();
    expect(r.username).toBeNull();
    expect(r.privacyOptions).toEqual([]);
  });
});

describe("recentTikTokPublishes", () => {
  it("keeps only rows that carry a publish_id, newest first", async () => {
    const r = await recentTikTokPublishes("t1", 10);
    expect(r).toEqual([{ publishId: "pub-b", at: new Date("2026-12-05T10:00:00Z") }]);
  });
});

describe("recordTikTokPostLive", () => {
  it("writes one row and looks up the username only then", async () => {
    const username = vi.fn(async () => "shop_erbil");
    const r = await recordTikTokPostLive("t1", "pub-1", BIG_ID, username);
    expect(username).toHaveBeenCalledTimes(1);
    expect(r.url).toBe(`https://www.tiktok.com/@shop_erbil/video/${BIG_ID}`);
    expect(m.create).toHaveBeenCalledTimes(1);
    const arg = m.create.mock.calls[0]![0] as unknown as { data: { tenantId: string; actor: string; action: string; metadata: Record<string, unknown> } };
    expect(arg.data).toMatchObject({ tenantId: "t1", actor: "SYSTEM", action: "app.tiktok_post_live", metadata: { publishId: "pub-1", postId: BIG_ID } });
  });

  it("an existing row is returned as it is: no second row, no username call", async () => {
    m.live = { publishId: "pub-1", postId: BIG_ID, url: "https://www.tiktok.com/@shop/video/" + BIG_ID };
    const username = vi.fn(async () => "other");
    const r = await recordTikTokPostLive("t1", "pub-1", "999999", username);
    expect(r.postId).toBe(BIG_ID);
    expect(username).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it("no link is stored when the username is unknown (never a guessed one)", async () => {
    const r = await recordTikTokPostLive("t1", "pub-2", "123456", async () => null);
    expect(r.url).toBeNull();
  });
});

describe("getTikTokPublishStatus", () => {
  it("refuses a publish_id this workspace did not make, without calling TikTok", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await getTikTokPublishStatus("t1", "someone-else")).toEqual({ error: "unknown publish id" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns status, post id and link, and stores the post once", async () => {
    m.publishRows = [{ publishId: "pub-9", target: "TT" }];
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("status/fetch")
        ? new Response(`{"error":{"code":"ok"},"data":{"status":"PUBLISH_COMPLETE","publicly_available_post_id":[${BIG_ID}]}}`, { status: 200 })
        : new Response(JSON.stringify({ error: { code: "ok" }, data: { creator_username: "shop_erbil", privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 600 } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await getTikTokPublishStatus("t1", "pub-9");
    expect(r).toEqual({ status: "PUBLISH_COMPLETE", failReason: undefined, postId: BIG_ID, url: `https://www.tiktok.com/@shop_erbil/video/${BIG_ID}` });
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it("while processing: status only, no post and no link", async () => {
    m.publishRows = [{ publishId: "pub-10", target: "TT" }];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":{"code":"ok"},"data":{"status":"PROCESSING_UPLOAD"}}', { status: 200 })),
    );
    expect(await getTikTokPublishStatus("t1", "pub-10")).toEqual({ status: "PROCESSING_UPLOAD", failReason: undefined, postId: null, url: null });
    expect(m.create).not.toHaveBeenCalled();
  });
});
