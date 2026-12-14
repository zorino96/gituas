import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const put = vi.fn(async (_p: string, _b: Uint8Array, _o?: unknown) => ({ url: "https://media.gituas.com/merchant/t1/ig-fit/picture-x.jpg", pathname: "merchant/t1/ig-fit/picture-x.jpg" }));
vi.mock("@/lib/storage", () => ({ put: (p: string, b: Uint8Array, o?: unknown) => put(p, b, o) }));

import { fitForInstagram, igCanvas, igFeedUrl } from "@/lib/merchant/ig-fit";

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#c03030" } }).jpeg().toBuffer();
const file = { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" as const };

describe("the shape of an Instagram feed picture", () => {
  beforeEach(() => put.mockClear());
  afterEach(() => vi.unstubAllGlobals());

  it("leaves allowed shapes alone and gives the others a canvas inside the limits", () => {
    expect(igCanvas(1080, 1080)).toBeNull();
    expect(igCanvas(1080, 1350)).toBeNull();
    expect(igCanvas(1910, 1000)).toBeNull();
    expect(igCanvas(614, 1107)).toEqual({ width: 1080, height: 1350 });
    const wide = igCanvas(3000, 1000)!;
    expect(wide.width / wide.height).toBeLessThanOrEqual(1.91);
  });

  it("puts a tall picture whole on a 4:5 canvas", async () => {
    const out = await fitForInstagram(new Uint8Array(await picture(614, 1107)));
    expect(await sharp(out!).metadata()).toMatchObject({ width: 1080, height: 1350, format: "jpeg" });
    expect(await fitForInstagram(new Uint8Array(await picture(800, 800)))).toBeNull();
  });

  it("stores the fitted picture and gives its address; a fitting one keeps its own", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(await picture(614, 1107)))));
    expect(await igFeedUrl(file, "t1")).toBe("https://media.gituas.com/merchant/t1/ig-fit/picture-x.jpg");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(await picture(900, 900)))));
    expect(await igFeedUrl(file, "t1")).toBe(file.url);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("writes a PNG named .jpg, and a picture over 8 MB, as a JPEG Instagram takes; a story keeps its shape", async () => {
    const png = await sharp({ create: { width: 900, height: 900, channels: 3, background: "#c03030" } }).png().toBuffer();
    expect(await sharp((await fitForInstagram(new Uint8Array(png)))!).metadata()).toMatchObject({ width: 900, height: 900, format: "jpeg" });
    const noise = await sharp({ create: { width: 3000, height: 3000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).jpeg({ quality: 100 }).toBuffer();
    expect(noise.byteLength).toBeGreaterThan(8 * 1024 * 1024);
    const small = (await fitForInstagram(new Uint8Array(noise)))!;
    expect(small.byteLength).toBeLessThan(8 * 1024 * 1024);
    const tall = new Uint8Array(await picture(614, 1107));
    expect(await fitForInstagram(tall, true)).toBeNull();
    expect(await fitForInstagram(tall)).not.toBeNull();
  });

  it("never reads a foreign address and falls back to the original on any trouble", async () => {
    const f = vi.fn(async () => { throw new Error("down"); });
    vi.stubGlobal("fetch", f);
    expect(await igFeedUrl({ ...file, url: "https://evil.example/a.jpg" }, "t1")).toBe("https://evil.example/a.jpg");
    expect(f).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await igFeedUrl(file, "t1")).toBe(file.url);
  });
});
