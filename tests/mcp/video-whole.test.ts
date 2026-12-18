import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { boxesWhole } from "@/lib/mcp/tools/chat-files";

const box = (type: string, body: number) => {
  const b = Buffer.alloc(8 + body);
  b.writeUInt32BE(8 + body, 0);
  b.write(type, 4, "latin1");
  return b;
};
const mp4 = Buffer.concat([box("ftyp", 16), box("moov", 100), box("mdat", 5000)]);

describe("boxesWhole (a video cut on the way is refused, not posted short)", () => {
  it("passes a whole file and fails the same file cut anywhere after its start", () => {
    expect(boxesWhole(mp4)).toBe(true);
    for (const n of [mp4.length - 1, 4000, 200, 30]) expect(boxesWhole(mp4.subarray(0, n))).toBe(false);
  });
  it("reads 64-bit box sizes and a last box that runs to the end", () => {
    const big = Buffer.alloc(16 + 50);
    big.writeUInt32BE(1, 0);
    big.write("mdat", 4, "latin1");
    big.writeBigUInt64BE(BigInt(66), 8);
    expect(boxesWhole(Buffer.concat([box("ftyp", 16), big]))).toBe(true);
    const open = box("mdat", 40);
    open.writeUInt32BE(0, 0);
    expect(boxesWhole(Buffer.concat([box("ftyp", 16), open]))).toBe(true);
  });
  it("a JPEG cut on the way is refused too; a whole one is kept as it came", async () => {
    const sharp = (await import("sharp")).default;
    const { readyFile } = await import("@/lib/mcp/tools/chat-files");
    const jpg = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#3366cc" } }).jpeg({ quality: 90 }).toBuffer();
    expect((await readyFile(jpg)).body).toBe(jpg);
    await expect(readyFile(jpg.subarray(0, Math.floor(jpg.length * 0.6)))).rejects.toThrow(/cut short/);
  });
  it("the proxy no longer sits in front of the upload box", () => {
    const proxy = readFileSync("src/proxy.ts", "utf8");
    expect(proxy).toMatch(/api\/mcp\/upload\)\.\*\)/);
  });
});
