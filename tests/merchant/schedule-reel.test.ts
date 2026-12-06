import { beforeEach, describe, expect, it, vi } from "vitest";

// A Facebook video kept for later (G-13): the Reel / plain-video choice and the AI label are stored inside ScheduledPost.input (no new column), only when they are not the default.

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

describe("schedulePublishAction with a Facebook video choice", () => {
  it("stores a chosen format and the AI label inside input", async () => {
    await schedulePublishAction({ caption: "x", targets: ["FB"], media: video(1), fbVideo: "REEL", aiGenerated: true }, when);
    expect(stored()).toEqual({ caption: "x", targets: ["FB"], media: video(1), fbVideo: "REEL", aiGenerated: true });
    expect(Object.keys(h.created[0].data).sort()).toEqual(["createdById", "input", "runAt", "tenantId"]);
  });

  it("leaves the default (AUTO, no AI label) out, so an ordinary video is stored as before", async () => {
    await schedulePublishAction({ caption: "x", targets: ["FB"], media: video(1), fbVideo: "AUTO" }, when);
    expect(stored()).toEqual({ caption: "x", targets: ["FB"], media: video(1) });
  });

  it("does not keep the choice for a post that does not go to Facebook", async () => {
    await schedulePublishAction({ caption: "x", targets: ["IG"], media: video(1), fbVideo: "REEL" }, when);
    expect(stored()).not.toHaveProperty("fbVideo");
  });

  it("refuses an unknown value", async () => {
    const r = await schedulePublishAction({ caption: "x", targets: ["FB"], media: video(1), fbVideo: "SHORTS" as never }, when);
    expect(r).toEqual({ ok: false, error: m.unknownTarget });
    expect(h.created).toHaveLength(0);
  });
});
