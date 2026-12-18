import { afterEach, describe, expect, it, vi } from "vitest";

import { igVideoTooBig } from "@/lib/publishers/instagram";

const MB = 1024 * 1024;
const sized = (n: number, ok = true) => vi.fn(async () => new Response(null, { status: ok ? 200 : 404, headers: { "content-length": String(n) } }));

afterEach(() => vi.unstubAllGlobals());

describe("igVideoTooBig", () => {
  const signal = new AbortController().signal;
  it("refuses a Reel over 300 MB and a story over 100 MB before any container is made", async () => {
    vi.stubGlobal("fetch", sized(301 * MB));
    expect(await igVideoTooBig("https://x/v.mp4", false, signal)).toMatch(/301 MB.*at most 300 MB/);
    vi.stubGlobal("fetch", sized(101 * MB));
    expect(await igVideoTooBig("https://x/v.mp4", true, signal)).toMatch(/story video of at most 100 MB/);
  });
  it("lets a fitting video, an unreadable size or a failed check through (Instagram decides)", async () => {
    vi.stubGlobal("fetch", sized(299 * MB));
    expect(await igVideoTooBig("https://x/v.mp4", false, signal)).toBeNull();
    vi.stubGlobal("fetch", sized(900 * MB, false));
    expect(await igVideoTooBig("https://x/v.mp4", false, signal)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("net"))));
    expect(await igVideoTooBig("https://x/v.mp4", false, signal)).toBeNull();
  });
});
