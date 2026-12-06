import { beforeEach, describe, expect, it, vi } from "vitest";

// A carousel kept for later (CAR-1): the whole ordered list is stored inside ScheduledPost.input (no new column), the same refusals
// apply as for a live post, and a row read back by the cron reaches publishForWorkspace with its list.

const h = vi.hoisted(() => ({ created: [] as { data: Record<string, unknown> }[], ws: { id: "t1", kind: "MERCHANT", role: "OWNER" } }));

vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    scheduledPost: {
      create: async (a: { data: Record<string, unknown> }) => {
        h.created.push(a);
        return { id: "s1" };
      },
    },
  },
}));
vi.mock("@/lib/billing/limits", () => ({
  assertWithin: async () => {},
  LimitReached: class extends Error {},
  limitMessage: () => "limit",
  newsroomFrozenError: async () => null,
}));
vi.mock("@/lib/i18n", async () => {
  const real = await vi.importActual<typeof import("@/lib/i18n")>("@/lib/i18n");
  return { ...real, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => h.ws }));

import { schedulePublishAction } from "@/app/app/publish/schedule-actions";
import { en } from "@/lib/i18n/en";

const photo = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/p${n}.jpg`, pathname: `merchant/t1/p${n}.jpg`, type: "IMAGE" as const });
const video = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/v${n}.mp4`, pathname: `merchant/t1/v${n}.mp4`, type: "VIDEO" as const });
// Two days ahead, as the composer sends it (Baghdad wall clock, YYYY-MM-DDTHH:mm).
const when = new Date(Date.now() + 2 * 86_400_000 + 3 * 3_600_000).toISOString().slice(0, 16);
const m = en.actions.publish;
const stored = () => h.created[0].data.input as Record<string, unknown>;

beforeEach(() => {
  h.created.length = 0;
});

describe("schedulePublishAction with a media list", () => {
  it("stores the ordered list in the row's input, and the first file as media too", async () => {
    const r = await schedulePublishAction({ caption: "later", targets: ["FB", "IG"], mediaList: [photo(1), photo(2), photo(3)] }, when);
    expect(r).toMatchObject({ ok: true, id: "s1" });
    expect(stored()).toEqual({ caption: "later", targets: ["FB", "IG"], media: photo(1), mediaList: [photo(1), photo(2), photo(3)] });
    // Nothing but the existing columns is written: the list lives in the JSON.
    expect(Object.keys(h.created[0].data).sort()).toEqual(["createdById", "input", "runAt", "tenantId"]);
  });

  it("mixed pictures and videos can be scheduled for Instagram alone", async () => {
    const r = await schedulePublishAction({ caption: "x", targets: ["IG"], mediaList: [photo(1), video(2)] }, when);
    expect(r).toMatchObject({ ok: true });
    expect((stored().mediaList as unknown[]).length).toBe(2);
  });

  it("a list of one is stored as the single post, without a list", async () => {
    await schedulePublishAction({ caption: "x", targets: ["FB"], mediaList: [photo(2)] }, when);
    expect(stored()).toEqual({ caption: "x", targets: ["FB"], media: photo(2) });
  });

  it("a single post is stored exactly as before", async () => {
    await schedulePublishAction({ caption: "x", targets: ["FB"], media: photo(1) }, when);
    expect(stored()).toEqual({ caption: "x", targets: ["FB"], media: photo(1) });
  });

  it.each([
    ["a video for Facebook", { targets: ["FB", "IG"] as never, mediaList: [photo(1), video(2)] }, m.carouselFbPhotosOnly],
    ["YouTube", { targets: ["YT"] as never, mediaList: [video(1), video(2)] }, m.carouselNoYoutube],
    ["more than 10", { targets: ["IG"] as never, mediaList: Array.from({ length: 11 }, (_, n) => photo(n)) }, m.carouselTooMany],
    ["a story", { targets: ["FB"] as never, mediaList: [photo(1), photo(2)], surface: "STORY" as const }, m.storyOneMedia],
    ["a file of another workspace", { targets: ["IG"] as never, mediaList: [photo(1), { ...photo(2), pathname: "merchant/t2/x.jpg" }] }, m.badFile],
    ["a PNG for Instagram", { targets: ["IG"] as never, mediaList: [photo(1), { ...photo(2), pathname: "merchant/t1/x.png" }] }, m.igJpgOnly],
  ])("refuses %s and stores nothing", async (_n, over, sentence) => {
    const r = await schedulePublishAction({ caption: "x", ...over }, when);
    expect(r).toEqual({ ok: false, error: sentence });
    expect(h.created).toHaveLength(0);
  });
});
