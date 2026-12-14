import { beforeEach, describe, expect, it, vi } from "vitest";

// Changing a post that still waits: in place, with the checks of a new one, and never one the clock may already have taken.

const m = vi.hoisted(() => ({ findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn(), held: vi.fn(), ws: {} as Record<string, unknown> }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: () => undefined }));
vi.mock("@/lib/db", () => ({ db: { scheduledPost: { findFirst: m.findFirst, updateMany: m.updateMany, create: m.create }, igPending: { updateMany: m.held } } }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => m.ws }));

import { cancelScheduledAction, updateScheduledAction } from "@/app/app/publish/schedule-actions";
import { en } from "@/lib/i18n/en";

const NOW = new Date("2026-12-14T10:00:00Z");
const RUN_AT = new Date("2026-12-14T18:00:00Z");
const file = (name: string, type: "IMAGE" | "VIDEO" = "IMAGE", ws = "t1") => ({ url: `https://abc.public.blob.vercel-storage.com/merchant/${ws}/${name}`, pathname: `merchant/${ws}/${name}`, type });
const old = { caption: "Old words", targets: ["FB", "IG"], media: file("1.jpg"), accounts: { FB: ["p1"], IG: ["i1"] }, aiGenerated: true };
const row = (input: unknown = old, surface = "FEED") => m.findFirst.mockResolvedValue({ input, runAt: RUN_AT, surface });
const written = () => m.updateMany.mock.calls.at(-1)![0] as { where: Record<string, unknown>; data: { input: Record<string, unknown>; runAt: Date } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  m.ws = { id: "t1", role: "OWNER" };
  m.updateMany.mockResolvedValue({ count: 1 });
  row();
  // Our storage: every file is there, and is what its name says.
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(new Uint8Array(url.endsWith(".mp4") ? [0, 0, 0, 32, 102, 116, 121, 112, 105, 115, 111, 109] : [0xff, 0xd8, 0xff, 0xe0]), { status: 206 })));
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe("updateScheduledAction", () => {
  it("changes only the words and keeps everything else, the time too", async () => {
    expect(await updateScheduledAction("sp1", { caption: "New words" })).toEqual({ ok: true, runAt: RUN_AT.toISOString() });
    expect(m.findFirst.mock.calls[0][0].where).toEqual({ id: "sp1", tenantId: "t1", status: "PENDING" });
    expect(written().data).toEqual({ input: { ...old, caption: "New words" }, runAt: RUN_AT });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("writes only over a post of this workspace that still waits and is not due within a minute", async () => {
    await updateScheduledAction("sp1", { caption: "x" });
    expect(written().where).toEqual({ id: "sp1", tenantId: "t1", status: "PENDING", runAt: { equals: RUN_AT, gt: new Date(NOW.getTime() + 60_000) } });
    // The clock took it between the read and the write.
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await updateScheduledAction("sp1", { caption: "x" })).toEqual({ ok: false, error: en.chat.scheduledPost.gone });
    m.findFirst.mockResolvedValue(null);
    expect(await updateScheduledAction("other", { caption: "x" })).toEqual({ ok: false, error: en.chat.scheduledPost.gone });
  });

  it("moves the time on the workspace's clock, with the rules of a new post", async () => {
    expect(await updateScheduledAction("sp1", { runAtLocal: "2026-12-15T21:00" })).toEqual({ ok: true, runAt: "2026-12-15T18:00:00.000Z" });
    m.updateMany.mockClear();
    expect(await updateScheduledAction("sp1", { runAtLocal: "2026-12-14T13:05" })).toEqual({ ok: false, error: en.actions.publish.tooSoon });
    expect(await updateScheduledAction("sp1", { runAtLocal: "2027-12-14T13:05" })).toEqual({ ok: false, error: en.actions.publish.tooFar });
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("replaces the file (the AI label goes with the old one) and refuses one that does not fit or is not the workspace's", async () => {
    await updateScheduledAction("sp1", { media: file("2.jpg") });
    expect(written().data.input).toEqual({ caption: "Old words", targets: ["FB", "IG"], media: file("2.jpg"), accounts: old.accounts });
    m.updateMany.mockClear();
    expect(await updateScheduledAction("sp1", { media: file("2.png") })).toEqual({ ok: false, error: en.actions.publish.igJpgOnly });
    expect(await updateScheduledAction("sp1", { media: file("2.jpg", "IMAGE", "t2") })).toEqual({ ok: false, error: en.actions.publish.badFile });
    expect((await updateScheduledAction("sp1", { caption: "x".repeat(3000) })).ok).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a new file that is not there", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    expect(await updateScheduledAction("sp1", { media: file("2.jpg") })).toEqual({ ok: false, error: en.actions.publish.badFile });
    expect(m.updateMany).not.toHaveBeenCalled();
    // The words alone are changed without looking at the file.
    expect((await updateScheduledAction("sp1", { caption: "New words" })).ok).toBe(true);
  });

  it("gives a YouTube video its new description, and leaves one the person wrote separately", async () => {
    const youtube = { title: "Clip", description: "Old words", privacy: "public", madeForKids: false };
    row({ caption: "Old words", targets: ["YT"], media: file("1.mp4", "VIDEO"), youtube });
    await updateScheduledAction("sp1", { caption: "New words" });
    expect(written().data.input).toMatchObject({ caption: "New words", youtube: { ...youtube, description: "New words" } });
    row({ caption: "Old words", targets: ["FB", "YT"], media: file("1.mp4", "VIDEO"), youtube: { ...youtube, description: "Its own" } });
    await updateScheduledAction("sp1", { caption: "New words" });
    expect(written().data.input).toMatchObject({ caption: "New words", youtube: { description: "Its own" } });
  });

  it("keeps a story a story, and refuses a list of files for it", async () => {
    row({ caption: "", targets: ["IG"], media: file("1.jpg"), surface: "STORY" }, "STORY");
    await updateScheduledAction("sp1", { media: file("2.jpg") });
    expect(written().data.input).toMatchObject({ surface: "STORY", media: file("2.jpg") });
    expect(await updateScheduledAction("sp1", { media: file("2.jpg"), mediaList: [file("2.jpg"), file("3.jpg")] })).toEqual({ ok: false, error: en.actions.publish.storyOneMedia });
  });

  it("is for the roles that may cancel a post", async () => {
    m.ws = { id: "t1", role: "MEMBER" };
    expect(await updateScheduledAction("sp1", { caption: "x" })).toEqual({ ok: false, error: en.common.notAllowed });
    expect(m.findFirst).not.toHaveBeenCalled();
  });
});

describe("a post that has begun", () => {
  const fb = { target: "FB", ok: true, externalId: "fb1" };
  const busy = { target: "IG", ok: false, error: "Instagram did not answer while preparing the post — retry shortly" };
  const held = { target: "IG", ok: false, pending: true, containerId: "c1", error: "still preparing" };
  const clock = (...outcomes: unknown[]) => row({ ...old, clock: { checked: true, tries: 1, outcomes } });

  it("is not changed any more once a platform has it", async () => {
    clock(fb, busy);
    expect(await updateScheduledAction("sp1", { caption: "x" })).toEqual({ ok: false, error: en.chat.scheduledPost.gone });
    clock(held);
    expect(await updateScheduledAction("sp1", { caption: "x" })).toEqual({ ok: false, error: en.chat.scheduledPost.gone });
    // May be out: a changed post is sent everywhere anew.
    clock({ target: "FB", ok: false, error: "Facebook did not answer in time; the post may still have gone through." }, busy);
    expect(await updateScheduledAction("sp1", { caption: "x" })).toEqual({ ok: false, error: en.chat.scheduledPost.gone });
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("can be changed while it is out nowhere, and starts fresh", async () => {
    clock(busy);
    expect((await updateScheduledAction("sp1", { caption: "New words" })).ok).toBe(true);
    expect(written().data).toEqual({ input: { ...old, caption: "New words" }, runAt: RUN_AT, lastError: null });
  });

  it("cancelling keeps what is out in the result and takes back the video Instagram holds", async () => {
    clock(fb, held);
    m.held.mockResolvedValue({ count: 1 });
    expect(await cancelScheduledAction("sp1")).toEqual({ ok: true });
    expect(m.held.mock.calls[0][0].where).toEqual({ tenantId: "t1", containerId: "c1", status: "WAITING" });
    expect(written().data).toEqual({ status: "CANCELLED", input: old, result: [fb, held] });
  });

  it("is not called cancelled when Instagram is publishing it this very moment", async () => {
    clock(held);
    m.held.mockResolvedValue({ count: 0 });
    expect(await cancelScheduledAction("sp1")).toEqual({ ok: false, error: en.actions.publish.cantCancel });
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("an ordinary waiting post is cancelled as before", async () => {
    expect(await cancelScheduledAction("sp1")).toEqual({ ok: true });
    expect(written().data).toEqual({ status: "CANCELLED" });
    // Only the turn that was read: the clock may have sent it meanwhile and put it back to wait.
    expect(written().where).toEqual({ id: "sp1", tenantId: "t1", status: "PENDING", runAt: RUN_AT });
  });
});
