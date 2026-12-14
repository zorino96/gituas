import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What would stop a scheduled post is found before its hour, and said once.

type Any = Record<string, any>;
const m = vi.hoisted(() => ({ creds: [] as any[], refused: null as any, posts: [] as any[], updateMany: vi.fn(), warn: vi.fn(async (..._a: any[]) => true), findMany: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    oAuthCredential: { findMany: async (a: Any) => m.creds.filter((c) => a.where.provider.in.includes(c.provider) && a.where.tenantId === "t1") },
    auditLog: { findMany: async (a: Any) => (m.refused && m.refused.createdAt > a.where.createdAt.gt ? [m.refused] : []) },
    scheduledPost: { findMany: m.findMany, updateMany: m.updateMany },
  },
}));
vi.mock("@/lib/chat/jobs", () => ({ warnAboutPost: m.warn }));

import { checkAhead, fileProblems, postProblems, sortOf } from "@/lib/merchant/precheck";

const NOW = Date.parse("2026-12-14T15:00:00Z");
const at = new Date(NOW);
const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytes([0x89], "PNG", [13, 10, 26, 10]);
const MP4 = bytes([0, 0, 0, 32], "ftypisom");
const HEIC = bytes([0, 0, 0, 32], "ftypheic");
const serve = (body: Uint8Array | number) => vi.stubGlobal("fetch", vi.fn(async () => (typeof body === "number" ? new Response("x", { status: body }) : new Response(body as unknown as BodyInit, { status: 206 }))));
const cred = (provider: string, id: string, more: Any = {}) => ({ provider, providerAccountId: id, expiresAt: null, refreshTokenEncrypted: null, updatedAt: new Date(NOW - 86_400_000), ...more });
const photo = { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" as const };
const post = (o: Any = {}) => ({ caption: "x", targets: ["FB", "IG"], media: photo, ...o }) as never;

beforeEach(() => {
  m.creds = [cred("META_FACEBOOK", "f1"), cred("META_FACEBOOK", "act_9"), cred("META_INSTAGRAM", "i1", { expiresAt: new Date(NOW + 86_400_000) })];
  m.refused = null;
  m.warn.mockClear();
  m.updateMany.mockReset().mockResolvedValue({ count: 1 });
  serve(JPEG);
});
afterEach(() => vi.unstubAllGlobals());

describe("postProblems", () => {
  it("finds nothing wrong with a post that can go out", async () => {
    expect(await postProblems("t1", post(), at)).toEqual([]);
  });

  it("an account that is gone, or has expired by then, is named with its platform", async () => {
    expect(await postProblems("t1", post({ accounts: { FB: ["gone"], IG: ["i1"] } }), at)).toEqual([{ target: "FB", kind: "reconnect" }]);
    expect(await postProblems("t1", post(), new Date(NOW + 2 * 86_400_000))).toEqual([{ target: "IG", kind: "reconnect" }]);
    // YouTube renews itself.
    m.creds = [cred("YOUTUBE", "y1", { expiresAt: new Date(NOW - 1), refreshTokenEncrypted: "r" })];
    expect(await postProblems("t1", post({ targets: ["YT"], media: undefined }), at)).toEqual([]);
  });

  it("several accounts and none chosen", async () => {
    m.creds.push(cred("META_FACEBOOK", "f2"));
    expect(await postProblems("t1", post(), at)).toEqual([{ target: "FB", kind: "account" }]);
    expect(await postProblems("t1", post({ accounts: { FB: ["f2"] } }), at)).toEqual([]);
  });

  it("with history, a connection the platform refused since it was last used counts as broken", async () => {
    m.refused = { createdAt: new Date(NOW - 1000), metadata: { target: "IG", error: 'Instagram container 400: {"code":190}' } };
    expect((await postProblems("t1", post({ targets: ["IG"] }), at, true))!).toEqual([{ target: "IG", kind: "reconnect" }]);
    expect(await postProblems("t1", post({ targets: ["IG"] }), at)).toEqual([]);
    m.refused.metadata.error = "Instagram did not answer while preparing the post — retry shortly";
    expect(await postProblems("t1", post({ targets: ["IG"] }), at, true)).toEqual([]);
  });

  it("the failure of another account, one that was removed, says nothing about the one that is left", async () => {
    m.refused = { createdAt: new Date(NOW - 1000), metadata: { target: "IG", accountId: "i0", error: "This account is not connected any more — reconnect." } };
    expect(await postProblems("t1", post({ targets: ["IG"] }), at, true)).toEqual([]);
    m.refused.metadata.accountId = "i1";
    expect(await postProblems("t1", post({ targets: ["IG"] }), at, true)).toEqual([{ target: "IG", kind: "reconnect" }]);
  });

  it("an account named twice is one account", async () => {
    expect(await postProblems("t1", post({ accounts: { FB: ["f1", "f1"] } }), at)).toEqual([]);
  });

  it("says nothing at all when it cannot know", async () => {
    serve(503);
    expect(await postProblems("t1", post(), at)).toBeNull();
  });
});

describe("fileProblems", () => {
  const both = [{ target: "FB", kind: "file" }, { target: "IG", kind: "file" }];
  it("a file that is gone", async () => {
    serve(404);
    expect(await fileProblems("t1", post())).toEqual(both);
  });
  it("a file that is not what its name says", async () => {
    serve(MP4);
    expect(await fileProblems("t1", post())).toEqual(both);
    serve(PNG); // written as a JPEG on the way to Instagram (ig-fit.ts)
    expect(await fileProblems("t1", post())).toEqual([]);
    serve(HEIC);
    expect(await fileProblems("t1", post())).toEqual([{ target: "IG", kind: "file" }]);
    serve(JPEG);
    expect(await fileProblems("t1", post({ media: { ...photo, type: "VIDEO" } }))).toEqual(both);
  });
  it("reads only our own storage", async () => {
    expect(await fileProblems("t1", post({ media: { ...photo, url: "https://evil.example/a.jpg" } }))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("sortOf tells the kinds apart", () => {
    expect([JPEG, PNG, MP4, HEIC, bytes([0x1a, 0x45, 0xdf, 0xa3]), bytes("<html>"), new Uint8Array()].map(sortOf)).toEqual(["jpeg", "image", "mp4", "heic", "webm", "other", "other"]);
  });
});

describe("checkAhead", () => {
  const row = (input: unknown) => ({ id: "p1", tenantId: "t1", createdById: "u1", input, runAt: new Date(NOW + 50 * 60_000), updatedAt: new Date(NOW - 5) });
  beforeEach(() => {
    m.creds = [cred("META_INSTAGRAM", "i1")];
  });

  it("looks at the posts of the next hour, marks each, and tells the owner once", async () => {
    m.findMany.mockResolvedValue([row(post())]);
    expect(await checkAhead(NOW)).toEqual({ checked: 1, warned: 1 });
    expect(m.findMany.mock.calls[0][0].where).toEqual({ status: "PENDING", runAt: { gt: new Date(NOW + 180_000), lte: new Date(NOW + 3_600_000) } });
    const claim = m.updateMany.mock.calls[0][0];
    // Only the version that was read is marked: the owner may be changing the post.
    expect(claim.where).toEqual({ id: "p1", status: "PENDING", updatedAt: new Date(NOW - 5) });
    expect(m.warn).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }), [{ target: "FB", kind: "reconnect" }]);
    m.findMany.mockResolvedValue([row(claim.data.input)]);
    expect(await checkAhead(NOW + 60_000)).toEqual({ checked: 0, warned: 0 });
    expect(m.warn).toHaveBeenCalledTimes(1);
  });

  it("stays quiet about a good post, one that was changed meanwhile, and one it cannot judge", async () => {
    m.findMany.mockResolvedValue([row(post({ targets: ["IG"] }))]);
    expect(await checkAhead(NOW)).toEqual({ checked: 1, warned: 0 });
    m.findMany.mockResolvedValue([row(post())]);
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await checkAhead(NOW)).toEqual({ checked: 0, warned: 0 });
    serve(503);
    m.updateMany.mockClear();
    expect(await checkAhead(NOW)).toEqual({ checked: 0, warned: 0 });
    expect(m.updateMany).not.toHaveBeenCalled();
    m.findMany.mockRejectedValue(new Error("down"));
    expect(await checkAhead(NOW)).toEqual({ checked: 0, warned: 0 });
    expect(m.warn).not.toHaveBeenCalled();
  });
});
