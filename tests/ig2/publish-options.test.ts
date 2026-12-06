import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst: vi.fn(), update: vi.fn() } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { db } from "@/lib/db";
import { publishToInstagram } from "@/lib/publishers/instagram";

// G-34 to G-39 in the publisher: the options reach the container call and nothing is created when a choice is wrong.

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });
let calls: { url: string; body: URLSearchParams }[];

beforeEach(() => {
  vi.resetAllMocks();
  calls = [];
  m.oAuthCredential.findFirst.mockResolvedValue({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", expiresAt: null });
  m.oAuthCredential.update.mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") });
      const path = new URL(url).pathname;
      if (path.endsWith("/123/media")) return json({ id: "c1" });
      if (path.endsWith("/c1")) return json({ status_code: "FINISHED" });
      if (path.endsWith("/media_publish")) return json({ id: "m1" });
      if (path.endsWith("/m1")) return json({ permalink: "https://www.instagram.com/p/x/" });
      return json({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const container = () => calls.find((c) => new URL(c.url).pathname.endsWith("/123/media"))!.body;

describe("publishToInstagram options", () => {
  it("a photo carries alt text, collaborators, tags, the AI label and a location", async () => {
    const r = await publishToInstagram("t1", {
      caption: "Hi",
      mediaUrl: "https://media.example/a.jpg",
      mediaType: "IMAGE",
      options: { altText: "A red bag", collaborators: ["ali"], userTags: [{ username: "brand", x: 0.4, y: 0.6 }], aiGenerated: true, locationId: "9988776" },
    });
    expect(r).toMatchObject({ ok: true, externalId: "m1" });
    const b = container();
    expect(b.get("image_url")).toBe("https://media.example/a.jpg");
    expect(b.get("alt_text")).toBe("A red bag");
    expect(b.get("collaborators")).toBe('["ali"]');
    expect(b.get("user_tags")).toBe('[{"username":"brand","x":0.4,"y":0.6}]');
    expect(b.get("is_ai_generated")).toBe("true");
    expect(b.get("location_id")).toBe("9988776");
  });

  it("a Reel carries the cover, the trial and the audio name, and still shares to the feed", async () => {
    // A video container is polled every 5 seconds: the clock is faked so the test does not wait.
    vi.useFakeTimers();
    const running = publishToInstagram("t1", {
      caption: "Hi",
      mediaUrl: "https://media.example/a.mp4",
      mediaType: "VIDEO",
      options: { coverUrl: "https://media.example/c.jpg", trial: "SS_PERFORMANCE", audioName: "Our song", altText: "ignored on a reel" },
    });
    await vi.runAllTimersAsync();
    await running;
    vi.useRealTimers();
    const b = container();
    expect(b.get("media_type")).toBe("REELS");
    expect(b.get("video_url")).toBe("https://media.example/a.mp4");
    expect(b.get("cover_url")).toBe("https://media.example/c.jpg");
    expect(b.get("trial_params")).toBe('{"graduation_strategy":"SS_PERFORMANCE"}');
    expect(b.get("audio_name")).toBe("Our song");
    expect(b.get("share_to_feed")).toBe("true");
    expect(b.has("alt_text")).toBe(false);
  });

  it("a Story keeps no caption but takes tags", async () => {
    await publishToInstagram("t1", { caption: "never sent", mediaUrl: "https://media.example/a.jpg", mediaType: "IMAGE", surface: "STORY", options: { userTags: [{ username: "brand" }], collaborators: ["ali"] } });
    const b = container();
    expect(b.get("media_type")).toBe("STORIES");
    expect(b.has("caption")).toBe(false);
    expect(b.get("user_tags")).toBe('[{"username":"brand"}]');
    expect(b.has("collaborators")).toBe(false);
  });

  it("a wrong choice stops the post before anything is created", async () => {
    const r = await publishToInstagram("t1", { caption: "Hi", mediaUrl: "https://media.example/a.jpg", mediaType: "IMAGE", options: { userTags: [{ username: "brand" }] } });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/needs a position/);
    expect(calls.some((c) => new URL(c.url).pathname.endsWith("/123/media"))).toBe(false);
  });

  it("without options the container is exactly what it was", async () => {
    await publishToInstagram("t1", { caption: "Hi", mediaUrl: "https://media.example/a.jpg", mediaType: "IMAGE" });
    expect([...container().keys()].sort()).toEqual(["access_token", "caption", "image_url"]);
  });
});
