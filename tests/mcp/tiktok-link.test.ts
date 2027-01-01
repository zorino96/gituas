import { beforeEach, describe, expect, it, vi } from "vitest";

// The TikTok personal link and the page behind it (F1). The link code, the TikTok rules and the page's server actions are real; the
// session, the database and the publish screen's own server actions are replaced. What is tested: the link works once, expires, and
// refuses another person or another workspace; nothing is posted without the person's own call with a privacy level they chose;
// the post goes through the same publish path as the publish screen (target TT) as that person in that workspace.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  links: [] as Row[],
  members: [] as Row[],
  session: { userId: "u1" } as { userId: string | null },
  seq: 0,
  actorSeen: [] as unknown[],
  ctx: { nickname: "Shop on TikTok", privacyOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxDurationSec: 600 } as Record<string, unknown>,
  published: [] as any[],
  /** The workspaces' connected accounts (what loadAccountLists reads), and the account each TikTok call was asked for. */
  creds: [] as Row[],
  contextFor: [] as (string | undefined)[],
  statusFor: [] as (string | undefined)[],
}));

vi.mock("@/auth", () => ({ auth: async () => (h.session.userId ? { user: { id: h.session.userId } } : null) }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpLink: {
      create: async ({ data }: { data: Row }) => void h.links.push({ id: `l${++h.seq}`, usedAt: null, createdAt: new Date(), ...data }),
      findUnique: async ({ where }: { where: Row }) => h.links.find((l) => l.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = h.links.filter((l) => l.id === where.id && !l.usedAt && (!where.expiresAt || l.expiresAt > where.expiresAt.gt));
        for (const l of hit) Object.assign(l, data);
        return { count: hit.length };
      },
    },
    oAuthCredential: { findMany: async ({ where }: { where: Row }) => h.creds.filter((c) => c.tenantId === where.tenantId) },
    membership: { findFirst: async ({ where }: { where: Row }) => h.members.find((m) => m.userId === where.userId && m.tenantId === where.tenantId) ?? null },
  },
}));
vi.mock("@/app/app/actions", async () => {
  const { currentActor } = await import("@/lib/mcp/actor");
  return {
    tiktokContextAction: async (accountId?: string) => {
      h.contextFor.push(accountId);
      h.actorSeen.push(currentActor());
      return { ok: true, ctx: h.ctx };
    },
    publishAction: async (input: { accounts?: { TT?: string[] } }) => {
      h.actorSeen.push(currentActor());
      h.published.push(input);
      return { ok: true, results: [{ target: "TT", ok: true, publishId: "pub1", accountId: input.accounts?.TT?.[0] }] };
    },
    tiktokStatusAction: async (_publishId: string, accountId?: string) => {
      h.statusFor.push(accountId);
      return { ok: true, status: "PUBLISH_COMPLETE" };
    },
  };
});

import { tiktokLinkContextAction, tiktokLinkPostAction, tiktokLinkStatusAction } from "@/app/mcp-link/tiktok/actions";
import { consumeLink, createLink, LINK_TTL_MS, peekLink } from "@/lib/mcp/links";
import { readTikTokLink } from "@/lib/mcp/tiktok-link";

const FORM = { privacy: "PUBLIC_TO_EVERYONE", allowComment: true, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, branded: false };
const PAYLOAD = { caption: "New shoes", pathname: "merchant/t1/mcp/a.jpg", url: "https://media.gituas.com/merchant/t1/mcp/a.jpg", kind: "image" };
const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;
const make = async (o: { userId?: string; tenantId?: string; payload?: Row } = {}, now?: Date) =>
  tokenOf((await createLink({ purpose: "tiktok", userId: o.userId ?? "u1", tenantId: o.tenantId ?? "t1", payload: (o.payload ?? PAYLOAD) as any }, now)).url);
const post = (token: string, over: Partial<typeof FORM> = {}, caption = "New shoes") => tiktokLinkPostAction(token, { caption, tiktok: { ...FORM, ...over } });

const cred = (tenantId: string, id: string): Row => ({ tenantId, provider: "TIKTOK", providerAccountId: id, providerAccountName: `Name ${id}`, avatarUrl: null, expiresAt: null, refreshTokenEncrypted: "x" });

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  h.links.length = 0;
  h.published.length = 0;
  h.actorSeen.length = 0;
  h.contextFor.length = 0;
  h.statusFor.length = 0;
  h.creds.length = 0;
  h.creds.push(cred("t1", "tt1"));
  h.session.userId = "u1";
  h.members.length = 0;
  h.members.push({ userId: "u1", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
  h.ctx = { nickname: "Shop on TikTok", privacyOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], commentDisabled: false, duetDisabled: false, stitchDisabled: false, maxDurationSec: 600 };
});

describe("the tiktok link", () => {
  it("is bound to its purpose: a connect or upload token is not a tiktok token, and the address is the tiktok page", async () => {
    const made = await createLink({ purpose: "tiktok", userId: "u1", tenantId: "t1", payload: PAYLOAD });
    expect(made.url).toMatch(/^https:\/\/gituas\.com\/mcp-link\/tiktok\?t=/);
    const t = tokenOf(made.url);
    expect(await peekLink(t, "connect")).toEqual({ ok: false, reason: "invalid" });
    expect(await peekLink(t, "upload")).toEqual({ ok: false, reason: "invalid" });
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("works once, expires after 15 minutes, and refuses another person or workspace", async () => {
    const now = new Date();
    const t = await make({}, now);
    expect(await peekLink(t, "tiktok", { userId: "u2" })).toEqual({ ok: false, reason: "wrong_user" });
    expect(await peekLink(t, "tiktok", { tenantId: "t2" })).toEqual({ ok: false, reason: "wrong_user" });
    expect(await peekLink(t, "tiktok", {}, new Date(now.getTime() + LINK_TTL_MS + 1000))).toEqual({ ok: false, reason: "expired" });
    expect((await consumeLink(t, "tiktok", { userId: "u1", tenantId: "t1" })).ok).toBe(true);
    expect(await consumeLink(t, "tiktok", { userId: "u1", tenantId: "t1" })).toEqual({ ok: false, reason: "used" });
  });

  it("is read back only when its file belongs to the link's own workspace and is https", () => {
    const info = (payload: Row, tenantId = "t1") => ({ id: "l", userId: "u1", tenantId, purpose: "tiktok" as const, payload });
    expect(readTikTokLink(info(PAYLOAD))).toMatchObject({ caption: "New shoes", media: { type: "IMAGE", pathname: "merchant/t1/mcp/a.jpg" } });
    expect(readTikTokLink(info({ ...PAYLOAD, kind: "video" }))?.media.type).toBe("VIDEO");
    expect(readTikTokLink(info(PAYLOAD, "t2"))).toBeNull();
    expect(readTikTokLink(info({ ...PAYLOAD, pathname: "merchant/t1/../t2/a.jpg" }))).toBeNull();
    expect(readTikTokLink(info({ ...PAYLOAD, url: "http://media.gituas.com/x.jpg" }))).toBeNull();
    expect(readTikTokLink(info({ ...PAYLOAD, kind: "audio" }))).toBeNull();
    expect(readTikTokLink(info({ ...PAYLOAD, when: "nonsense" }))?.when).toBeUndefined();
    expect(readTikTokLink(info({ ...PAYLOAD, when: "2026-12-05T18:00:00.000Z" }))?.when).toBe("2026-12-05T18:00:00.000Z");
  });

  it("reads several photos (items) in order, only when every one is this workspace's own picture", () => {
    const info = (payload: Row, tenantId = "t1") => ({ id: "l", userId: "u1", tenantId, purpose: "tiktok" as const, payload });
    const item = (n: number, over: Row = {}) => ({ url: `https://media.gituas.com/merchant/t1/mcp/p${n}.jpg`, pathname: `merchant/t1/mcp/p${n}.jpg`, kind: "image", ...over });
    const read = readTikTokLink(info({ caption: "Look", items: [item(1), item(2), item(3)] }));
    expect(read?.media.pathname).toBe("merchant/t1/mcp/p1.jpg");
    expect(read?.mediaList?.map((f) => f.pathname)).toEqual(["merchant/t1/mcp/p1.jpg", "merchant/t1/mcp/p2.jpg", "merchant/t1/mcp/p3.jpg"]);
    expect(readTikTokLink(info({ items: [item(1), item(2, { kind: "video" })] }))).toBeNull();
    expect(readTikTokLink(info({ items: [item(1), item(2, { pathname: "merchant/t2/x.jpg" })] }))).toBeNull();
    expect(readTikTokLink(info({ items: [item(1), item(2)] }, "t2"))).toBeNull();
    expect(readTikTokLink(info({ items: Array.from({ length: 11 }, (_, n) => item(n)) }))).toBeNull();
    // One item (or none) is the old single-file link.
    expect(readTikTokLink(info({ ...PAYLOAD, items: [item(1)] }))?.mediaList).toBeUndefined();
  });

  it("the page posts a link's whole photo list as one TikTok post, from the link row only", async () => {
    const items = [1, 2].map((n) => ({ url: `https://media.gituas.com/merchant/t1/mcp/p${n}.jpg`, pathname: `merchant/t1/mcp/p${n}.jpg`, kind: "image" }));
    const t = await make({ payload: { caption: "Look", items } });
    const r = await tiktokLinkPostAction(t, { caption: "Look", tiktok: FORM });
    expect(r).toMatchObject({ ok: true, publishId: "pub1" });
    expect(h.published[0]).toMatchObject({ targets: ["TT"], media: { pathname: "merchant/t1/mcp/p1.jpg", type: "IMAGE" }, mediaList: [{ pathname: "merchant/t1/mcp/p1.jpg" }, { pathname: "merchant/t1/mcp/p2.jpg" }] });
  });
});

describe("the page's actions", () => {
  it("shows TikTok's own creator info (as the person, in the link's workspace) without using the link up", async () => {
    const t = await make();
    const r = await tiktokLinkContextAction(t);
    expect(r).toMatchObject({ ok: true, ctx: { nickname: "Shop on TikTok" } });
    expect(h.actorSeen).toEqual([{ userId: "u1", tenantId: "t1" }]);
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("posts only when the person sends their own choices, through the publish path with target TT, as that person", async () => {
    const t = await make();
    const r = await post(t);
    expect(r).toMatchObject({ ok: true, tenantId: "t1", publishId: "pub1" });
    expect(h.published).toHaveLength(1);
    expect(h.published[0]).toMatchObject({
      caption: "New shoes",
      targets: ["TT"],
      media: { pathname: "merchant/t1/mcp/a.jpg", type: "IMAGE" },
      tiktok: { privacy: "PUBLIC_TO_EVERYONE", allowComment: true, allowDuet: false, allowStitch: false, commercial: false },
    });
    expect(h.actorSeen.at(-1)).toEqual({ userId: "u1", tenantId: "t1" });
  });

  it("has no default privacy: without a choice, or with a level TikTok did not offer, nothing is posted and the link stays valid", async () => {
    const t = await make();
    expect(await post(t, { privacy: null as unknown as string })).toMatchObject({ ok: false, used: false });
    expect(await post(t, { privacy: "FOLLOWER_OF_CREATOR" })).toMatchObject({ ok: false, used: false });
    expect(h.published).toHaveLength(0);
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("holds TikTok's commercial-content rules: a disclosure needs a type, and branded content cannot be private", async () => {
    const t = await make();
    expect(await post(t, { commercial: true })).toMatchObject({ ok: false, used: false });
    expect(await post(t, { commercial: true, branded: true, privacy: "SELF_ONLY" })).toMatchObject({ ok: false, used: false });
    expect(h.published).toHaveLength(0);
    expect(await post(t, { commercial: true, yourBrand: true })).toMatchObject({ ok: true });
    expect(h.published[0].tiktok).toMatchObject({ commercial: true, yourBrand: true, branded: false });
  });

  it("works once: a second press, or two at the same moment, posts a single time", async () => {
    const t = await make();
    const both = await Promise.all([post(t), post(t)]);
    expect(both.filter((x) => x.ok)).toHaveLength(1);
    expect(h.published).toHaveLength(1);
    expect(await post(t)).toMatchObject({ ok: false, error: "invalid" });
    expect(h.published).toHaveLength(1);
  });

  it("an expired link posts nothing", async () => {
    const t = await make({}, new Date(Date.now() - LINK_TTL_MS - 60_000));
    expect(await post(t)).toMatchObject({ ok: false });
    expect(h.published).toHaveLength(0);
  });

  it("another signed-in person cannot use someone else's link", async () => {
    const t = await make();
    h.session.userId = "u2";
    h.members.push({ userId: "u2", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
    expect(await post(t)).toMatchObject({ ok: false, error: "invalid" });
    expect(await tiktokLinkContextAction(t)).toMatchObject({ ok: false });
    h.session.userId = null;
    expect(await post(t)).toMatchObject({ ok: false });
    expect(h.published).toHaveLength(0);
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("a person who no longer belongs to the workspace, or may not post there, cannot post", async () => {
    const t = await make();
    h.members.length = 0;
    expect(await post(t)).toMatchObject({ ok: false });
    h.members.push({ userId: "u1", tenantId: "t1", role: "MEMBER", tenant: { kind: "MERCHANT" } });
    expect(await post(t)).toMatchObject({ ok: false });
    expect(h.published).toHaveLength(0);
  });

  it("refuses a link whose file is another workspace's, and is off when MCP is off", async () => {
    const t = await make({ payload: { ...PAYLOAD, pathname: "merchant/t2/mcp/a.jpg" } });
    expect(await post(t)).toMatchObject({ ok: false, error: "invalid" });
    const ok = await make();
    process.env.MCP_ENABLED = "0";
    expect(await post(ok)).toMatchObject({ ok: false });
    expect(h.published).toHaveLength(0);
  });

  it("checks a video's length against what the creator may post", async () => {
    h.ctx = { ...h.ctx, maxDurationSec: 30 };
    const t = await make({ payload: { ...PAYLOAD, pathname: "merchant/t1/mcp/v.mp4", url: "https://media.gituas.com/merchant/t1/mcp/v.mp4", kind: "video" } });
    expect(await tiktokLinkPostAction(t, { caption: "x", durationSec: 90, tiktok: FORM })).toMatchObject({ ok: false, used: false });
    expect(await tiktokLinkPostAction(t, { caption: "x", durationSec: 20, tiktok: FORM })).toMatchObject({ ok: true });
    expect(h.published[0].media).toMatchObject({ type: "VIDEO", durationSec: 20 });
  });

  it("the status check is only for a member of that workspace", async () => {
    expect(await tiktokLinkStatusAction("t1", "pub1")).toMatchObject({ ok: true, status: "PUBLISH_COMPLETE" });
    expect(await tiktokLinkStatusAction("t2", "pub1")).toMatchObject({ ok: false });
    h.session.userId = null;
    expect(await tiktokLinkStatusAction("t1", "pub1")).toMatchObject({ ok: false });
  });
});

// A workspace with two TikTok accounts: the person says which one, and a missing or wrong choice never uses the link up.
describe("several TikTok accounts", () => {
  beforeEach(() => void h.creds.push(cred("t1", "tt2"), cred("t2", "other")));
  const postTo = (token: string, accountId?: string) => tiktokLinkPostAction(token, { caption: "New shoes", tiktok: FORM, accountId });

  it("without a choice nothing is posted and the link is not used up", async () => {
    const t = await make();
    expect(await postTo(t)).toEqual({ ok: false, error: "account", used: false });
    expect(h.published).toHaveLength(0);
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("with a choice: TikTok's settings are read for that account, it alone gets the post, and its status is asked", async () => {
    const t = await make();
    await tiktokLinkContextAction(t, "tt2");
    const r = await postTo(t, "tt2");
    expect(r).toMatchObject({ ok: true, publishId: "pub1", accountId: "tt2" });
    expect(h.contextFor).toEqual(["tt2", "tt2"]);
    expect(h.published[0].accounts).toEqual({ TT: ["tt2"] });
    await tiktokLinkStatusAction("t1", "pub1", "tt2");
    expect(h.statusFor).toEqual(["tt2"]);
  });

  it("another workspace's account is refused without using the link up", async () => {
    const t = await make();
    expect(await postTo(t, "other")).toEqual({ ok: false, error: "account", used: false });
    expect(h.published).toHaveLength(0);
    expect(h.contextFor).toHaveLength(0);
    expect((await peekLink(t, "tiktok")).ok).toBe(true);
  });

  it("with one account and no choice it works as before: no account is named", async () => {
    h.creds.splice(1);
    const t = await make();
    expect(await postTo(t)).toMatchObject({ ok: true });
    expect(h.contextFor).toEqual([undefined]);
    expect(h.published[0].accounts).toBeUndefined();
  });
});
