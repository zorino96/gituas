import { beforeEach, describe, expect, it, vi } from "vitest";

// The life of a scheduled post on the clock, minute by minute: the real route and the real turns over a small table; only the platforms are played.

type Any = Record<string, any>;
const w = vi.hoisted(() => ({ posts: [] as any[], afterRead: undefined as undefined | (() => Promise<void>), lang: null as string | null, parked: [] as any[], publish: vi.fn(), tell: vi.fn(async (_p: any) => true), move: vi.fn(async (_p: any) => undefined) }));

vi.mock("@/lib/cron-auth", () => ({ cronAuthorized: () => true }));
vi.mock("@/lib/advideo/auto", () => ({ tickAdVideos: async () => ({}) }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ finishPendingInstagram: async () => ({}) }));
vi.mock("@/lib/studio/jobs", () => ({ pollStudio: async () => ({}) }));
vi.mock("@/lib/comments/batch", () => ({ runCommentBatches: async () => ({}) }));
vi.mock("@/lib/merchant/precheck", () => ({ checkAhead: async () => ({ checked: 0, warned: 0 }) }));
vi.mock("@/lib/chat/jobs", () => ({ settleChatJobs: async () => ({}), moveChatJob: w.move, tellPostEnded: w.tell }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: w.publish }));
vi.mock("@/lib/db", () => {
  const hits = (r: Any, q: Any): boolean =>
    Object.entries(q).every(([k, v]: [string, any]) => (v && typeof v === "object" && !(v instanceof Date) ? (!("lte" in v) || r[k] <= v.lte) && (!("lt" in v) || r[k] < v.lt) && (!("notIn" in v) || !v.notIn.includes(r[k])) : v instanceof Date ? +r[k] === +v : r[k] === v));
  const put = (r: Any, data: Any) => Object.assign(r, { updatedAt: new Date() }, structuredClone(data));
  return {
    db: {
      scheduledPost: {
        findMany: async (a: Any) => {
          const read = structuredClone(w.posts.filter((r) => hits(r, a.where)));
          if (a.where.status === "PENDING") await w.afterRead?.();
          return read;
        },
        updateMany: async (a: Any) => {
          const rows = w.posts.filter((r) => hits(r, a.where));
          rows.forEach((r) => put(r, a.data));
          return { count: rows.length };
        },
        update: async (a: Any) => {
          const r = w.posts.find((x) => hits(x, a.where));
          if (!r) throw new Error("P2025");
          return put(r, a.data);
        },
      },
      tenantUiLang: { findUnique: async () => (w.lang ? { lang: w.lang } : null) },
      igPending: { findFirst: async (a: Any) => w.parked.find((r) => r.containerId === a.where.containerId && r.tenantId === a.where.tenantId) ?? null },
    },
  };
});

import { GET } from "@/app/api/cron/scheduled/route";
import { hasBegun, postOf, RETRY_PAUSES_MS } from "@/lib/merchant/scheduled-run";
import { classifyFailure, CUT_OFF } from "@/lib/publishers/failure";
import { friendlyError } from "@/app/app/format";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const START = Date.parse("2026-12-14T15:00:00Z");
const input = { caption: "Weekend offer", targets: ["FB", "IG"], media: { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" } };
const BUSY = "Instagram did not answer while preparing the post — retry shortly";
const fb = { target: "FB", ok: true, externalId: "fb1" };
const ig = { target: "IG", ok: true, externalId: "ig1" };
const no = (target: string, error: string, more: Any = {}) => ({ target, ok: false, error, ...more });

const post = () => w.posts[0] as Any;
const sentTo = (n: number) => (w.publish.mock.calls[n][1] as Any).targets;
/** The external clock: a call every minute. */
async function minutes(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await GET(new Request("http://x/api/cron/scheduled"));
    vi.setSystemTime(Date.now() + 60_000);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  w.posts = [{ id: "p1", tenantId: "t1", createdById: "u1", status: "PENDING", surface: "FEED", runAt: new Date(START), input: structuredClone(input), lastError: null, result: null, updatedAt: new Date(START - 1000) }];
  w.parked = [];
  w.lang = null;
  w.afterRead = undefined;
  w.publish.mockReset();
  w.tell.mockClear();
  w.move.mockClear();
  return () => vi.useRealTimers();
});

describe("a platform that was busy", () => {
  it("is asked again by itself, alone, and the post ends as published without a word about the trouble", async () => {
    w.publish.mockResolvedValueOnce([fb, no("IG", BUSY)]).mockResolvedValueOnce([ig]);
    await minutes(1);
    expect(post()).toMatchObject({ status: "PENDING", runAt: new Date(START + RETRY_PAUSES_MS[0]) });
    expect(post().lastError).toMatch(/goes on by itself/);
    expect(post().lastError).toContain("Already out on FB");
    expect(w.move).toHaveBeenCalledWith(expect.objectContaining({ jobId: "p1", dueAt: new Date(START + RETRY_PAUSES_MS[0]) }));
    await minutes(60);
    expect(w.publish).toHaveBeenCalledTimes(2);
    expect(sentTo(0)).toEqual(["FB", "IG"]);
    expect(sentTo(1)).toEqual(["IG"]);
    expect(post()).toMatchObject({ status: "DONE", lastError: null, result: [fb, ig] });
    // The answers live in the result only.
    expect(post().input).toEqual({ ...input, clock: { tries: 2 } });
    expect(w.tell).not.toHaveBeenCalled();
  });

  it("is tried a fixed number of times with growing pauses, then the owner is told once", async () => {
    const at: number[] = [];
    w.publish.mockImplementation(async (_ws: Any, p: Any) => {
      at.push(Date.now() - START);
      return p.targets.map((t: string) => (t === "FB" ? fb : no(t, BUSY)));
    });
    await minutes(120);
    expect(at).toEqual([0, 2, 9, 25].map((x) => x * 60_000));
    expect(w.publish.mock.calls.map((_, n) => sentTo(n))).toEqual([["FB", "IG"], ["IG"], ["IG"], ["IG"]]);
    expect(post()).toMatchObject({ status: "DONE", lastError: `IG: ${BUSY}` });
    expect(post().result).toEqual([fb, no("IG", BUSY)]);
    expect(w.tell).toHaveBeenCalledTimes(1);
    expect(w.tell.mock.calls[0][0]).toMatchObject({ id: "p1", status: "DONE", tries: 4 });
  });

  it("with several accounts only the one that failed is asked again", async () => {
    post().input.accounts = { FB: ["f1"], IG: ["i1", "i2"] };
    w.publish.mockResolvedValueOnce([{ ...fb, accountId: "f1" }, { ...ig, accountId: "i1" }, no("IG", BUSY, { accountId: "i2" })]).mockResolvedValueOnce([{ ...ig, externalId: "ig2", accountId: "i2" }]);
    await minutes(5);
    expect(w.publish.mock.calls[1][1]).toMatchObject({ targets: ["IG"], accounts: { IG: ["i2"] } });
    expect(w.publish.mock.calls[1][1].accounts.FB).toBeUndefined();
    expect(post().status).toBe("DONE");
    expect(post().result).toHaveLength(3);
  });

  it("a throw before anything was sent is tried again too", async () => {
    w.publish.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce([fb, ig]);
    await minutes(5);
    expect(sentTo(1)).toEqual(["FB", "IG"]);
    expect(post()).toMatchObject({ status: "DONE", lastError: null });
  });
});

describe("a failure that does not pass by itself", () => {
  it.each([
    ["may be out after all", "Facebook did not answer in time; the post may still have gone through."],
    ["disconnected", "Facebook Page not connected (or token expired — reconnect)"],
    ["a server error on the last call", 'Facebook publish 500: {"code":1}'],
    ["nobody knows", "something new"],
  ])("is never repeated: %s", async (_name, error) => {
    w.publish.mockResolvedValue([no("FB", error), ig]);
    await minutes(60);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post()).toMatchObject({ status: "DONE", lastError: `FB: ${error}` });
    expect(w.tell).toHaveBeenCalledTimes(1);
  });

  it("stands while another platform is asked again", async () => {
    w.publish.mockResolvedValueOnce([no("FB", "Facebook did not answer in time; the post may still have gone through."), no("IG", BUSY)]).mockResolvedValueOnce([ig]);
    await minutes(60);
    expect(w.publish).toHaveBeenCalledTimes(2);
    expect(sentTo(1)).toEqual(["IG"]);
    expect(post().result).toMatchObject([{ target: "FB", ok: false }, { target: "IG", ok: true }]);
  });

  it("a post that is refused as a whole fails at once", async () => {
    w.publish.mockResolvedValue({ error: "A carousel takes 2 to 10 photos or videos." });
    await minutes(30);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post()).toMatchObject({ status: "FAILED", result: null });
  });
});

describe("an Instagram video that is still being prepared", () => {
  const held = no("IG", "still preparing", { pending: true, containerId: "c1" });
  beforeEach(() => {
    w.parked = [{ tenantId: "t1", containerId: "c1", status: "WAITING", mediaId: null, lastError: null, updatedAt: new Date(START) }];
    w.publish.mockResolvedValueOnce([fb, held]);
  });

  it("is waited for, never sent again, and called published only when it is", async () => {
    await minutes(40);
    expect(post().status).toBe("PENDING");
    expect(hasBegun(post().input)).toBe(true);
    Object.assign(w.parked[0], { status: "DONE", mediaId: "m9" });
    await minutes(3);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post()).toMatchObject({ status: "DONE", lastError: null, result: [fb, { target: "IG", ok: true, externalId: "m9" }] });
  });

  it("that fails later is reported, and one that may be out is not repeated", async () => {
    Object.assign(w.parked[0], { status: "UNKNOWN", lastError: "no answer from media_publish" });
    await minutes(40);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post().status).toBe("DONE");
    expect(post().lastError).toMatch(/did not answer the publish call/);
    expect(w.tell).toHaveBeenCalledTimes(1);
  });

  it("a container cut off while it was being published counts as maybe out", async () => {
    w.parked[0].status = "PUBLISHING";
    await minutes(30);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post().lastError).toMatch(/did not answer the publish call/);
  });

  it("a container Instagram dropped is made again for Instagram alone", async () => {
    Object.assign(w.parked[0], { status: "FAILED", lastError: "container status EXPIRED" });
    w.publish.mockResolvedValueOnce([ig]);
    await minutes(10);
    expect(w.publish).toHaveBeenCalledTimes(2);
    expect(sentTo(1)).toEqual(["IG"]);
    expect(post().status).toBe("DONE");
  });
});

describe("a run that was cut off in the middle", () => {
  const stuck = (clock?: Any) => Object.assign(post(), { status: "RUNNING", updatedAt: new Date(START - 16 * 60_000), input: { ...input, ...(clock ? { clock } : {}) } });

  it("on the first try fails and is never sent again", async () => {
    stuck();
    await minutes(30);
    expect(w.publish).not.toHaveBeenCalled();
    expect(post()).toMatchObject({ status: "FAILED", lastError: CUT_OFF, result: null });
    expect(w.tell).toHaveBeenCalledTimes(1);
  });

  it("on a later try keeps what was out and doubts only what was being sent", async () => {
    stuck({ checked: true, tries: 1, outcomes: [fb, no("IG", BUSY)] });
    await minutes(30);
    expect(w.publish).not.toHaveBeenCalled();
    expect(post()).toMatchObject({ status: "DONE", lastError: `IG: ${CUT_OFF}`, result: [fb, no("IG", CUT_OFF)] });
  });
});

describe("calls of the clock that overlap", () => {
  it("a call that read the post before another one sent it does not send it everywhere again", async () => {
    w.publish.mockResolvedValueOnce([fb, no("IG", BUSY)]).mockResolvedValue([fb, ig]);
    // The second call runs from start to end between the first one's read and its claim.
    w.afterRead = async () => {
      w.afterRead = undefined;
      await GET(new Request("http://x/api/cron/scheduled"));
    };
    await GET(new Request("http://x/api/cron/scheduled"));
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post()).toMatchObject({ status: "PENDING", runAt: new Date(START + RETRY_PAUSES_MS[0]) });
  });

  it("a run so slow that its post was closed as cut off never puts it back in the queue", async () => {
    w.publish.mockImplementationOnce(async () => {
      vi.setSystemTime(START + 16 * 60_000);
      await GET(new Request("http://x/api/cron/scheduled"));
      return [no("FB", "Facebook did not answer in time while uploading the photos — retry shortly."), no("IG", BUSY)];
    });
    await minutes(60);
    expect(w.publish).toHaveBeenCalledTimes(1);
    expect(post()).toMatchObject({ status: "FAILED", lastError: CUT_OFF });
  });

  it("but when it did go out, that is written down", async () => {
    w.publish.mockImplementationOnce(async () => {
      vi.setSystemTime(START + 16 * 60_000);
      await GET(new Request("http://x/api/cron/scheduled"));
      return [fb, ig];
    });
    await minutes(1);
    expect(post()).toMatchObject({ status: "DONE", lastError: null, result: [fb, ig] });
  });
});

describe("a waiting post and the version of the app before this clock", () => {
  it("is refused there once a platform has or may have it, and is whole again here", async () => {
    const { isFbVideoFormat } = await import("@/lib/publishers/reel-rules");
    post().input.fbVideo = "REEL";
    w.publish.mockResolvedValueOnce([fb, no("IG", BUSY)]).mockResolvedValueOnce([ig]);
    await minutes(1);
    // The old publish core answers such a post with an error before anything is sent.
    expect(isFbVideoFormat(post().input.fbVideo)).toBe(false);
    expect(postOf(post().input)).toEqual({ ...input, fbVideo: "REEL" });
    await minutes(5);
    expect(w.publish.mock.calls[1][1]).toMatchObject({ targets: ["IG"], fbVideo: "REEL" });
    expect(post().input).toEqual({ ...input, fbVideo: "REEL", clock: { tries: 2 } });
  });

  it("goes on there when it is out nowhere", async () => {
    w.publish.mockResolvedValueOnce([no("FB", BUSY), no("IG", BUSY)]);
    await minutes(1);
    expect(post().input.fbVideo).toBeUndefined();
  });
});

// Audit D8: a failed post is explained in the language the owner uses.
describe("the owner's language", () => {
  it.each([["en", en], ["ar", ar], ["ckb", ckb]] as const)("words our own refusals in %s", async (lang, t) => {
    w.lang = lang;
    post().input = { ...structuredClone(input), targets: ["TT"] };
    await minutes(1);
    expect(post()).toMatchObject({ status: "FAILED", lastError: t.actions.publish.noTiktokSchedule });
  });

  it("is passed to the publisher, so its refusals come in it too", async () => {
    w.lang = "en";
    w.publish.mockResolvedValue([fb, ig]);
    await minutes(1);
    expect(w.publish.mock.calls[0][2]).toBe(en);
  });

  it.each([["en", en], ["ar", ar]] as const)("words a cut-off post in %s, still as one that may be out, and the screen shows it as written", async (lang, t) => {
    w.lang = lang;
    Object.assign(post(), { status: "RUNNING", updatedAt: new Date(START - 60 * 60_000) });
    await minutes(1);
    expect(post()).toMatchObject({ status: "FAILED", lastError: t.actions.publish.cutOff });
    expect(classifyFailure(post().lastError)).toBe("maybe_published");
    expect(friendlyError(post().lastError, t)).toBe(t.actions.publish.cutOff);
    expect(friendlyError(t.actions.publish.carouselTooMany, t)).toBe(t.actions.publish.carouselTooMany);
  });
});
