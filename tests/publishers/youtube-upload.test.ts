import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, update } = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findFirst, update } } }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { publishToYouTube } from "@/lib/publishers/youtube";
import { mp4Header } from "./mp4-fixture";

const VIDEO_URL = "https://media.example.test/clip.mp4";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

/**
 * Serves `video` for the storage URL (a plain 200: no Range support, so the file is read once) and answers the resumable upload:
 * the session start (metadata kept as text) and the one PUT that finishes it with an id.
 */
function serve(video: Uint8Array) {
  const uploads: string[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith(UPLOAD)) {
      uploads.push(String(init?.body));
      return new Response("{}", { status: 200, headers: { location: "https://upload.example.test/session1" } });
    }
    if (url === "https://upload.example.test/session1") return new Response(JSON.stringify({ id: "vid123" }), { status: 200, headers: { "content-type": "application/json" } });
    if (url === VIDEO_URL) return new Response(video as unknown as BodyInit, { status: 200 });
    return new Response("unexpected", { status: 500 });
  });
  return { uploads, spy };
}

const content = (description: string) => ({ title: "Cardigan", description, videoUrl: VIDEO_URL, privacy: "public" as const, madeForKids: false });

beforeEach(() => {
  findFirst.mockReset();
  update.mockReset();
  update.mockResolvedValue({});
  findFirst.mockResolvedValue({
    id: "cred1",
    tokenEncrypted: "sealed",
    refreshTokenEncrypted: null,
    expiresAt: new Date(Date.now() + 3_600_000),
    providerAccountId: "UCabc",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("publishToYouTube and Shorts", () => {
  it("adds #Shorts once to a vertical video of up to 3 minutes and says it is a Short", async () => {
    const { uploads } = serve(mp4Header(1080, 1920, 60));
    const r = await publishToYouTube("ws1", content("Summer sale"));
    expect(r).toMatchObject({ ok: true, externalId: "vid123", short: true });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain('"description":"Summer sale\\n\\n#Shorts"');
    expect(uploads[0].split("#Shorts").length - 1).toBe(1);
  });

  it("leaves a landscape video's description alone and does not call it a Short", async () => {
    const { uploads } = serve(mp4Header(1920, 1080, 60));
    const r = await publishToYouTube("ws1", content("Summer sale"));
    expect(r.ok).toBe(true);
    expect(r.short).toBeUndefined();
    expect(uploads[0]).toContain('"description":"Summer sale"');
    expect(uploads[0]).not.toContain("#Shorts");
  });

  it("does not add a second #Shorts when the description already has one", async () => {
    const { uploads } = serve(mp4Header(720, 1280, 30));
    await publishToYouTube("ws1", content("Sale #Shorts"));
    expect(uploads[0].split("#Shorts").length - 1).toBe(1);
  });

  it("treats a file it cannot read as not a Short and keeps the description", async () => {
    const { uploads } = serve(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    const r = await publishToYouTube("ws1", content("Sale"));
    expect(r.ok).toBe(true);
    expect(r.short).toBeUndefined();
    expect(uploads[0]).toContain('"description":"Sale"');
  });

  it("does not call a vertical video over 3 minutes a Short", async () => {
    const { uploads } = serve(mp4Header(1080, 1920, 181));
    const r = await publishToYouTube("ws1", content("Long one"));
    expect(r.short).toBeUndefined();
    expect(uploads[0]).not.toContain("#Shorts");
  });
});
