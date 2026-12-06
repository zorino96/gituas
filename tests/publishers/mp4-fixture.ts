// A tiny MP4 header built in memory for tests: ftyp, then moov with mvhd and one video track (tkhd).
// Not a playable video, only the boxes the size and length readers look at.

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
const mvhd = (timescale: number, duration: number) => box("mvhd", zeros(4), zeros(8), u32(timescale), u32(duration), zeros(80));
const tkhd = (w: number, h: number) =>
  box("tkhd", zeros(4), zeros(8), u32(1), zeros(4), u32(0), zeros(8), zeros(4), zeros(4), u32(0x10000), u32(0), zeros(4), u32(0), u32(0x10000), zeros(4), zeros(4), zeros(4), u32(0x40000000), fixed(w), fixed(h));
const moov = (...p: Uint8Array[]) => box("moov", ...p);
const ftyp = () => box("ftyp", new TextEncoder().encode("isom"), zeros(4), new TextEncoder().encode("isom"));

/** A file of `seconds` length whose video track is `w` x `h` pixels (the display size, no rotation). */
export function mp4Header(w: number, h: number, seconds: number): Uint8Array {
  return cat(ftyp(), moov(mvhd(1000, seconds * 1000), box("trak", tkhd(w, h))));
}
