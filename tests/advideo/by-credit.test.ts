import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A paid Gituas AI plan has no counts: the AI credit is the only limit of videos and pictures. Here the real counters, meter and render
// charge run against the in-memory rows of the billing tests: what is left is what the credit pays for, a video or picture it does not
// cover is refused and says so, and nothing is made unpaid when a charge cannot be made.

const made = vi.hoisted(() => ({ videos: 0 }));
vi.mock("@/lib/db", async () => {
  const { fakeDbModule } = await import("../ai/fake-billing-db");
  const { db } = fakeDbModule();
  // The day and month counters read the new number back from their upsert, as Prisma returns the row.
  const upsert = db.usage.upsert;
  db.usage.upsert = (async (args: Parameters<typeof upsert>[0]) => {
    await upsert(args);
    return db.usage.findUnique({ where: args.where });
  }) as never;
  return { db: Object.assign(db, { adVideo: { count: async () => 0, create: async () => ({ id: `v${++made.videos}` }) } }) };
});
vi.mock("@/lib/ai/render-spend", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/render-spend")>();
  return { ...real, rendersLeft: vi.fn(real.rendersLeft), chargeRender: vi.fn(real.chargeRender), chargeVideoRender: vi.fn(real.chargeVideoRender) };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ({ id: "t1", role: "OWNER", kind: "MERCHANT" })) }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/lib/ai/image", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/image")>()), createImage: vi.fn(), imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/ai/review-idea", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/review-idea")>()), reviewIdea: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/storage", () => ({ put: vi.fn(async (pathname: string) => ({ url: `https://x.public.blob.vercel-storage.com/${pathname}`, pathname })), head: vi.fn(), list: vi.fn(), del: vi.fn() }));

import { balance, count, key, onPlan, reset, st } from "../ai/fake-billing-db";
import { generateAiImageAction } from "@/app/app/publish/ai-image-action";
import { workspaceVideos } from "@/lib/advideo/limits";
import { createAdVideo, type CreateInput } from "@/lib/advideo/prepare";
import { createImage, ImageError } from "@/lib/ai/image";
import { imagesLeft } from "@/lib/ai/image-left";
import { lineMicro, OPTIONAL_SHARE } from "@/lib/ai/meter";
import { OPENROUTER_FEE } from "@/lib/ai/models";
import { chargeRender, chargeVideoRender, countRenders, rendersLeft } from "@/lib/ai/render-spend";
import { reviewIdea } from "@/lib/ai/review-idea";
import { RENDER_USD } from "@/lib/billing/economics";
import { SHOP_LIMITS, tenantLimits } from "@/lib/shop/plans";

// The workspace's allowance: the BASIC plan's and its Free shop's together.
const aiUsd = tenantLimits(["FREE"], "BASIC").aiUsd;
/** The allowance's part for videos and pictures is used up: only a top-up balance pays from here. */
const useUpOptionalPart = () => st.usage.set(key("ai_micro"), lineMicro(aiUsd, OPTIONAL_SHARE));
const fresh = (cost: number) => countRenders({ allowanceUsd: aiUsd, spentMicro: 0, creditUsd: 0, costUsd: cost });
const shop = (plan = "FREE") => [{ id: "s1", tenantId: "t1", plan, planPaidUntil: null }];
const input: CreateInput = { tenantId: "t1", storeId: "s1", tier: "LITE", topic: null, productId: null, voice: "shilan", targets: [], autoPost: false, source: "MANUAL", createdById: null };
const picture = { idea: "the bag on a marble table", productId: null, refUrls: [], shape: "square" as const };

beforeEach(async () => {
  vi.clearAllMocks();
  reset(onPlan("BASIC"));
  st.stores = shop();
  made.videos = 0;
  vi.mocked(createImage).mockResolvedValue(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#c33" } }).png().toBuffer());
  vi.mocked(reviewIdea).mockResolvedValue({ text: "a bag", summary: "", kept: false } as never);
});

describe("videos on a paid AI plan", () => {
  it("goes on after 17 videos in a month (16 was the old count): the credit pays for the next one", async () => {
    st.usage.set(key("advideo_lite"), 17);
    expect(await createAdVideo(input)).toEqual({ ok: true, id: "v1" });
    expect(count("advideo_lite")).toBe(18);
    expect(count("ai_micro")).toBe(Math.round(RENDER_USD.video * 1e6));
  });

  it("refuses a video only when the credit does not cover it, and gives the place back", async () => {
    useUpOptionalPart();
    // A balance too small for a whole video.
    st.tenant.aiCreditUsd = RENDER_USD.video / 2;
    expect(await createAdVideo(input)).toEqual({ ok: false, error: "credit" });
    expect([count("advideo_lite"), made.videos]).toEqual([0, 0]);
    expect(balance()).toBeCloseTo(RENDER_USD.video / 2);
    st.tenant.aiCreditUsd = 1;
    expect(await createAdVideo(input)).toEqual({ ok: true, id: "v1" });
    expect(balance()).toBeLessThan(1);
    useUpOptionalPart();
    st.tenant.aiCreditUsd = 0;
    expect(await createAdVideo(input)).toEqual({ ok: false, error: "ai" });
  });

  it("says how many more the credit pays for, never the runaway stop; a kind the plan does not have stays at none", async () => {
    const v = await workspaceVideos("t1");
    expect(v.byCredit).toBe(true);
    expect(v.LITE.left).toBe(fresh(RENDER_USD.video));
    expect(v.PRO).toMatchObject({ limit: 0, left: 0 });
    useUpOptionalPart();
    expect((await workspaceVideos("t1")).LITE.left).toBe(0);
    st.tenant.aiCreditUsd = 2;
    expect((await workspaceVideos("t1")).LITE.left).toBeGreaterThan(0);
  });

  it("gives no number at all when the credit cannot be read", async () => {
    vi.mocked(rendersLeft).mockResolvedValueOnce(null);
    await expect(workspaceVideos("t1")).rejects.toThrow(/could not be read/);
    vi.mocked(rendersLeft).mockRejectedValueOnce(new Error("down"));
    await expect(workspaceVideos("t1")).rejects.toThrow("down");
  });

  it("makes nothing unpaid when the charge itself fails: with no count the credit is the only bound", async () => {
    vi.mocked(chargeVideoRender).mockRejectedValueOnce(new Error("down"));
    expect(await createAdVideo(input)).toEqual({ ok: false, error: "credit" });
    expect([count("advideo_lite"), made.videos]).toEqual([0, 0]);
  });

  it("refuses a video when the charge says nothing was taken: the plan could not be read, and no count would stop free ones", async () => {
    vi.mocked(chargeVideoRender).mockResolvedValueOnce({ ok: true, charged: false });
    expect(await createAdVideo(input)).toEqual({ ok: false, error: "credit" });
    expect([count("advideo_lite"), made.videos]).toEqual([0, 0]);
  });

  it("leaves an older shop plan as it was: its count, and a failed charge does not block it", async () => {
    reset();
    st.stores = shop("MERCHANT");
    const v = await workspaceVideos("t1");
    expect(v.byCredit).toBeUndefined();
    expect(v.LITE).toEqual({ limit: SHOP_LIMITS.MERCHANT.videosPerMonth, used: 0, left: SHOP_LIMITS.MERCHANT.videosPerMonth });
    vi.mocked(chargeVideoRender).mockRejectedValueOnce(new Error("down"));
    expect(await createAdVideo(input)).toEqual({ ok: true, id: "v1" });
    expect(rendersLeft).not.toHaveBeenCalled();
  });
});

describe("pictures on a paid AI plan", () => {
  it("says about how many the credit pays for, and how many were made", async () => {
    st.usage.set(key("ai_image"), 7);
    expect(await imagesLeft("t1")).toEqual({ month: fresh(RENDER_USD.image), used: 7, byCredit: true });
    useUpOptionalPart();
    expect(await imagesLeft("t1")).toEqual({ month: 0, used: 7, byCredit: true });
    vi.mocked(rendersLeft).mockResolvedValueOnce(null);
    await expect(imagesLeft("t1")).rejects.toThrow(/could not be read/);
  });

  it("keeps the older shop plan's count and its answer", async () => {
    reset();
    st.stores = shop("MERCHANT");
    st.usage.set(key("ai_image"), 2);
    expect(await imagesLeft("t1")).toEqual({ month: SHOP_LIMITS.MERCHANT.imagesPerMonth - 2 });
  });

  it("makes a picture past the old count of 6 and takes it out of the credit", async () => {
    st.usage.set(key("ai_image"), 6);
    expect((await generateAiImageAction({ ...picture, review: false })).ok).toBe(true);
    expect(count("ai_micro")).toBe(Math.round(RENDER_USD.image * 1e6));
  });

  it("says the credit does not cover a picture, before the idea's review is paid for", async () => {
    useUpOptionalPart();
    const r = await generateAiImageAction(picture);
    expect(r).toEqual({ ok: false, error: "Your AI credit is not enough for another picture. Buy or renew an AI plan, or top up your balance." });
    expect(reviewIdea).not.toHaveBeenCalled();
    expect(createImage).not.toHaveBeenCalled();
    expect(count("ai_image")).toBe(0);
  });

  it("books what an answer in words cost, gives the picture's credit back and keeps the place, however often it is asked", async () => {
    vi.mocked(createImage).mockRejectedValueOnce(new ImageError("refused", 0.02)).mockRejectedValueOnce(new ImageError("refused", 0.004));
    const first = Math.round(0.02 * (1 + OPENROUTER_FEE) * 1e6);
    expect((await generateAiImageAction({ ...picture, review: false })).ok).toBe(false);
    expect(count("ai_micro")).toBe(first);
    expect(count("ai_image")).toBe(1);
    expect((await generateAiImageAction({ ...picture, review: false })).ok).toBe(false);
    expect(count("ai_micro")).toBe(first + Math.round(0.004 * (1 + OPENROUTER_FEE) * 1e6));
    expect(count("ai_image")).toBe(2);
    // Refused before anything was made: free, as before.
    vi.mocked(createImage).mockRejectedValueOnce(new ImageError("refused"));
    const before = count("ai_micro");
    expect((await generateAiImageAction({ ...picture, review: false })).ok).toBe(false);
    expect([count("ai_micro"), count("ai_image")]).toEqual([before, 2]);
  });

  it("makes nothing unpaid when the charge is refused or fails, and gives the place back", async () => {
    const notTaken = () => vi.mocked(chargeRender).mockResolvedValueOnce({ ok: true, charged: false });
    for (const fail of [() => vi.mocked(chargeRender).mockResolvedValueOnce({ ok: false }), () => vi.mocked(chargeRender).mockRejectedValueOnce(new Error("down")), notTaken]) {
      fail();
      expect((await generateAiImageAction({ ...picture, review: false })).ok).toBe(false);
      expect(count("ai_image")).toBe(0);
    }
    expect(createImage).not.toHaveBeenCalled();
  });
});
