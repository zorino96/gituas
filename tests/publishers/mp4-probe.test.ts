import { describe, expect, it } from "vitest";
import { probeMp4, readMoov } from "@/lib/publishers/mp4-probe";

const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const x of p) (out.set(x, o), (o += x.length));
  return out;
};
const box = (type: string, ...payload: Uint8Array[]) => {
  const body = cat(...payload);
  return cat(u32(8 + body.length), new TextEncoder().encode(type), body);
};
const zeros = (n: number) => new Uint8Array(n);
const fixed = (n: number) => u32(Math.round(n * 65536));

/** mvhd v0: version/flags, created, modified, timescale, duration, then the rest of the fixed 100-byte body. */
const mvhd = (timescale: number, duration: number) => box("mvhd", zeros(4), zeros(8), u32(timescale), u32(duration), zeros(80));
/** tkhd v0 with an identity matrix, or a 90-degree one (a = 0, b = 1). */
const tkhd = (w: number, h: number, rotated = false) =>
  box(
    "tkhd",
    zeros(4), zeros(8), u32(1), zeros(4), u32(0), // version/flags, created+modified, track id, reserved, duration
    zeros(8), zeros(4), zeros(4), // reserved, layer+alt group, volume+reserved
    u32(rotated ? 0 : 0x10000), u32(rotated ? 0x10000 : 0), zeros(4), u32(rotated ? 0xffff0000 : 0), u32(rotated ? 0 : 0x10000), zeros(4), zeros(4), zeros(4), u32(0x40000000),
    fixed(w), fixed(h),
  );
const trak = (w: number, h: number, rotated = false) => box("trak", tkhd(w, h, rotated));
const moov = (...p: Uint8Array[]) => box("moov", ...p);

describe("readMoov", () => {
  it("reads the video track size and the movie length, skipping the audio track (size 0)", () => {
    const m = moov(mvhd(1000, 45_000), trak(0, 0), trak(1080, 1920));
    expect(readMoov(m.subarray(8))).toEqual({ width: 1080, height: 1920, durationSec: 45 });
  });

  it("swaps width and height when the matrix rotates the picture by 90 degrees", () => {
    const m = moov(mvhd(600, 6000), trak(1920, 1080, true));
    expect(readMoov(m.subarray(8))).toEqual({ width: 1080, height: 1920, durationSec: 10 });
  });

  it("answers null for a file with no video track", () => {
    expect(readMoov(moov(mvhd(1000, 1000), trak(0, 0)).subarray(8))).toBeNull();
    expect(readMoov(new Uint8Array(3))).toBeNull();
  });
});

/** A fetch that serves `file` with Range support (206 and Content-Range), and counts the bytes it sent. */
function rangeFetch(file: Uint8Array, opts: { ranges?: boolean } = {}) {
  const sent = { bytes: 0, calls: 0 };
  const f = (async (_url: string, init?: RequestInit) => {
    sent.calls++;
    const range = /bytes=(\d+)-(\d+)/.exec(String((init?.headers as Record<string, string>)?.Range ?? ""));
    if (!range || opts.ranges === false) return new Response(file as unknown as BodyInit, { status: 200 });
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.length - 1);
    const part = file.slice(start, end + 1);
    sent.bytes += part.length;
    return new Response(part as unknown as BodyInit, { status: 206, headers: { "content-range": `bytes ${start}-${end}/${file.length}` } });
  }) as unknown as typeof fetch;
  return { f, sent };
}

describe("probeMp4", () => {
  const ftyp = box("ftyp", new TextEncoder().encode("isom"), zeros(4), new TextEncoder().encode("isom"));
  const mdat = box("mdat", zeros(200_000));
  const info = moov(mvhd(1000, 30_000), trak(720, 1280));

  it("finds a moov that comes after a large mdat without downloading the video", async () => {
    const { f, sent } = rangeFetch(cat(ftyp, mdat, info));
    expect(await probeMp4("https://x/v.mp4", f)).toEqual({ width: 720, height: 1280, durationSec: 30 });
    expect(sent.bytes).toBeLessThan(2000);
  });

  it("finds a moov at the front", async () => {
    const { f } = rangeFetch(cat(ftyp, info, mdat));
    expect(await probeMp4("https://x/v.mp4", f)).toMatchObject({ width: 720, height: 1280 });
  });

  it("answers null when the host ignores Range, or the file is not an MP4", async () => {
    expect(await probeMp4("https://x/v.mp4", rangeFetch(cat(ftyp, mdat, info), { ranges: false }).f)).toBeNull();
    expect(await probeMp4("https://x/v.mp4", rangeFetch(new TextEncoder().encode("not a video at all, just text")).f)).toBeNull();
  });

  it("answers null when the request fails", async () => {
    const boom = (async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    expect(await probeMp4("https://x/v.mp4", boom)).toBeNull();
  });
});
