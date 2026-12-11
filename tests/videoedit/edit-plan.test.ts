import { describe, expect, it } from "vitest";

// The pure ffmpeg builders of the chat's video editor (adfilm/edit-plan.mjs): no ffmpeg runs here, only the arguments and the text it is given.
import { assText, atempoChain, baseArgs, buildAss, cuesOf, finishArgs, geometry, needsFinish, parseProbe, parseSilences, pieces, planChunks } from "../../adfilm/edit-plan.mjs";

const probe = (over: Record<string, unknown> = {}) => ({ width: 1920, height: 1080, duration: 60, hasAudio: true, ...over });
const joined = (a: string[]) => a.join(" ");
const graphOf = (a: string[]) => a[a.indexOf("-filter_complex") + 1];

describe("parseProbe", () => {
  const json = (v: Record<string, unknown>, extra: unknown[] = [{ codec_type: "audio" }]) => ({ streams: [{ codec_type: "video", width: 1920, height: 1080, ...v }, ...extra], format: { duration: "12.5" } });

  it("reads the size, the length and whether there is sound", () => {
    expect(parseProbe(json({}))).toEqual({ width: 1920, height: 1080, duration: 12.5, hasAudio: true });
    expect(parseProbe(json({}, [])).hasAudio).toBe(false);
  });

  it("turns the size of a phone video stored sideways (it is shown the other way round)", () => {
    expect(parseProbe(json({ side_data_list: [{ rotation: -90 }] }))).toMatchObject({ width: 1080, height: 1920 });
    expect(parseProbe(json({ tags: { rotate: "270" } }))).toMatchObject({ width: 1080, height: 1920 });
    expect(parseProbe(json({ side_data_list: [{ rotation: 180 }] }))).toMatchObject({ width: 1920, height: 1080 });
  });

  it("reads a file with no picture as width 0, from a string or garbage, never throwing", () => {
    expect(parseProbe({ streams: [{ codec_type: "audio" }], format: { duration: "3" } }).width).toBe(0);
    expect(parseProbe("not json").width).toBe(0);
    expect(parseProbe(JSON.stringify(json({}))).width).toBe(1920);
  });
});

describe("geometry", () => {
  it("has the three shapes", () => {
    expect(geometry("vertical", probe())).toEqual({ W: 1080, H: 1920 });
    expect(geometry("square", probe())).toEqual({ W: 1080, H: 1080 });
    expect(geometry("wide", probe())).toEqual({ W: 1920, H: 1080 });
  });
  it("keeps the first clip's own shape when none is asked, never bigger than 1920x1080 and always even", () => {
    expect(geometry(undefined, probe({ width: 3840, height: 2160 }))).toEqual({ W: 1920, H: 1080 });
    expect(geometry(undefined, probe({ width: 2160, height: 3840 }))).toEqual({ W: 1080, H: 1920 });
    expect(geometry(undefined, probe({ width: 640, height: 360 }))).toEqual({ W: 640, H: 360 });
    const g = geometry(undefined, probe({ width: 1001, height: 563 }));
    expect(g.W % 2).toBe(0);
    expect(g.H % 2).toBe(0);
  });
});

describe("pieces", () => {
  const probes = [probe({ duration: 30 }), probe({ duration: 10 })];
  it("clamps each piece to the real length of its file and adds up the seconds", () => {
    const r = pieces([{ from: 5, to: 500 }, { to: 4 }], probes);
    expect(r.pieces).toEqual([{ src: 0, from: 5, to: 30 }, { src: 1, from: 0, to: 4 }]);
    expect(r.seconds).toBe(29);
  });
  it("drops an empty piece and a file with no length", () => {
    expect(pieces([{ from: 40 }, { from: 9.99 }], probes).pieces).toEqual([]);
    expect(pieces([{}], [probe({ duration: 0 })]).pieces).toEqual([]);
  });
  it("lets the same file be used twice (cutting the middle out)", () => {
    const r = pieces([{ to: 10 }, { from: 20 }], [probe({ duration: 30 }), probe({ duration: 30 })]);
    expect(r.pieces.map((p: { from: number; to: number }) => [p.from, p.to])).toEqual([[0, 10], [20, 30]]);
  });
});

describe("atempoChain", () => {
  it("is one step inside 0.5 to 2 and a chain outside it", () => {
    expect(atempoChain(1.5)).toBe("atempo=1.5");
    expect(atempoChain(4)).toBe("atempo=2,atempo=2");
    expect(atempoChain(3)).toBe("atempo=2,atempo=1.5");
    expect(atempoChain(0.25)).toBe("atempo=0.5,atempo=0.5");
    expect(atempoChain(0.4)).toBe("atempo=0.5,atempo=0.8");
  });
});

describe("baseArgs", () => {
  const files = ["in-0.mp4", "in-1.mp4"];
  const base = { files, geo: { W: 1080, H: 1920 }, fit: "crop", speed: 1, keepSound: true, out: "base.mp4" };

  it("cuts each piece at the input and joins them with one concat", () => {
    const probes = [probe(), probe({ width: 1080, height: 1920, hasAudio: false })];
    const list = [{ src: 0, from: 5, to: 15 }, { src: 1, from: 0, to: 8 }];
    const args = baseArgs({ ...base, probes, list });
    const s = joined(args);
    expect(s).toContain("-ss 5 -t 10 -i in-0.mp4 -ss 0 -t 8 -i in-1.mp4");
    expect(graphOf(args)).toContain("concat=n=2:v=1:a=1[vc][ac]");
    // The clip with no sound gets silence of its own length.
    expect(graphOf(args)).toContain("anullsrc=r=44100:cl=stereo:d=8");
    expect(graphOf(args)).toContain("[0:a]aresample=44100");
    expect(args.at(-1)).toBe("base.mp4");
    expect(s).toContain("-c:v libx264");
  });

  it("fills the frame by cropping, or keeps everything on a blurred background", () => {
    const probes = [probe()];
    const list = [{ src: 0, from: 0, to: 10 }];
    expect(graphOf(baseArgs({ ...base, probes, list }))).toContain("force_original_aspect_ratio=increase,crop=1080:1920");
    const blur = graphOf(baseArgs({ ...base, probes, list, fit: "blur" }));
    expect(blur).toContain("boxblur");
    expect(blur).toContain("force_original_aspect_ratio=decrease");
    expect(blur).toContain("overlay=(W-w)/2:(H-h)/2");
  });

  it("only scales a clip that already has the frame's shape", () => {
    const g = graphOf(baseArgs({ ...base, probes: [probe({ width: 1080, height: 1920 })], list: [{ src: 0, from: 0, to: 5 }] }));
    expect(g).toContain("scale=1080:1920,setsar=1");
    expect(g).not.toContain("crop=");
  });

  it("speeds the picture and the sound up together", () => {
    const g = graphOf(baseArgs({ ...base, probes: [probe()], list: [{ src: 0, from: 0, to: 10 }], speed: 4 }));
    expect(g).toContain("[vc]setpts=PTS/4[vo]");
    expect(g).toContain("[ac]atempo=2,atempo=2[ao]");
    expect(graphOf(baseArgs({ ...base, probes: [probe()], list: [{ src: 0, from: 0, to: 10 }] }))).toContain("[vc]null[vo]");
  });

  it("writes no sound when asked to, and caps the length of the result", () => {
    const args = baseArgs({ ...base, probes: [probe()], list: [{ src: 0, from: 0, to: 10 }], keepSound: false });
    expect(args).toContain("-an");
    expect(args).not.toContain("[ao]");
    expect(args[args.indexOf("-t", args.indexOf("libx264"))]).toBe("-t");
  });
});

describe("needsFinish", () => {
  it("is only true when something goes over the base file", () => {
    expect(needsFinish({}, false)).toBe(false);
    expect(needsFinish({ mute: true }, false)).toBe(false);
    expect(needsFinish({ text: [{ text: "a" }] }, false)).toBe(true);
    expect(needsFinish({ logo: { corner: "top-left" } }, false)).toBe(true);
    expect(needsFinish({ music: "lofi" }, false)).toBe(true);
    expect(needsFinish({}, true)).toBe(true);
    // Muting with subtitles asked: the base kept the sound to be read, so the finishing pass must remove it even with no words found.
    expect(needsFinish({ mute: true, subtitles: true }, false)).toBe(true);
  });
});

describe("finishArgs", () => {
  const geo = { W: 1080, H: 1920 };
  const common = { geo, duration: 20, fontsDir: "/f", out: "final.mp4" };

  it("burns the .ass file with the shipped fonts and keeps the sound as it is", () => {
    const a = finishArgs({ ...common, i: { base: "base.mp4", ass: "sub.ass" }, spec: {}, hasSound: true });
    expect(graphOf(a)).toBe("[0:v]ass=sub.ass:fontsdir=/f[vs]");
    expect(joined(a)).toContain("-map [vs]");
    expect(joined(a)).toContain("-map 0:a -c:a copy");
  });

  it("puts the logo in the corner asked, with a margin", () => {
    const tl = graphOf(finishArgs({ ...common, i: { base: "base.mp4", logo: "logo.png" }, spec: { logo: { corner: "top-left" } }, hasSound: true }));
    expect(tl).toContain("overlay=x=43:y=43");
    const br = graphOf(finishArgs({ ...common, i: { base: "base.mp4", logo: "logo.png" }, spec: { logo: { corner: "bottom-right" } }, hasSound: true }));
    expect(br).toContain("overlay=x=W-w-43:y=H-h-43");
  });

  it("mixes the music quietly under the sound, or replaces the sound when muted", () => {
    const under = graphOf(finishArgs({ ...common, i: { base: "base.mp4", bed: "bed.wav" }, spec: {}, hasSound: true }));
    expect(under).toContain("[1:a]volume=0.3[bed]");
    expect(under).toContain("amix=inputs=2:duration=first:normalize=0");
    const replace = graphOf(finishArgs({ ...common, i: { base: "base.mp4", bed: "bed.wav" }, spec: { mute: true }, hasSound: true }));
    expect(replace).not.toContain("amix");
    expect(replace).toContain("atrim=duration=20");
  });

  it("drops the sound when muted and there is no music", () => {
    const a = finishArgs({ ...common, i: { base: "base.mp4", ass: "sub.ass" }, spec: { mute: true }, hasSound: true });
    expect(a).toContain("-an");
    expect(joined(a)).not.toContain("-map 0:a");
  });

  it("numbers the extra inputs in order", () => {
    const a = finishArgs({ ...common, i: { base: "base.mp4", logo: "logo.png", bed: "bed.wav" }, spec: { logo: { corner: "top-right" } }, hasSound: true });
    expect(a.filter((x: string) => x === "-i")).toHaveLength(3);
    expect(graphOf(a)).toContain("[1:v]scale=");
    expect(graphOf(a)).toContain("[2:a]volume=0.3");
  });
});

describe("speech pieces", () => {
  it("reads the silences ffmpeg printed", () => {
    const err = "[silencedetect @ 0x1] silence_start: 3.5\n[silencedetect @ 0x1] silence_end: 4.1 | silence_duration: 0.6\n[silencedetect] silence_start: 9\n[silencedetect] silence_end: 9.4 | silence_duration: 0.4";
    expect(parseSilences(err)).toEqual([{ start: 3.5, end: 4.1 }, { start: 9, end: 9.4 }]);
    expect(parseSilences("nothing")).toEqual([]);
  });

  it("cuts at the quiet place nearest to ten seconds, between five and twelve", () => {
    const chunks = planChunks(25, [{ start: 9.5, end: 10.1 }, { start: 3, end: 3.5 }, { start: 19, end: 19.6 }]);
    expect(chunks[0]).toEqual({ start: 0, end: 9.8 });
    expect(chunks.at(-1)?.end).toBe(25);
    for (const c of chunks) expect(c.end - c.start).toBeLessThanOrEqual(12.0001);
  });

  it("cuts every ten seconds when there is no silence, covers the whole video and never gives more than forty pieces", () => {
    const c = planChunks(35, []);
    expect(c.map((x: { start: number; end: number }) => [x.start, x.end])).toEqual([[0, 10], [10, 20], [20, 30], [30, 35]]);
    expect(planChunks(5000, [])).toHaveLength(40);
    expect(planChunks(4, [])).toEqual([{ start: 0, end: 4 }]);
  });

  it("splits a chunk's text into short lines timed inside the chunk", () => {
    const cues = cuesOf("one two three four five six seven eight nine ten eleven twelve", 10, 20);
    expect(cues.length).toBeGreaterThan(1);
    for (const c of cues) {
      expect(c.text.split(" ").length).toBeLessThanOrEqual(7);
      expect(c.start).toBeGreaterThanOrEqual(10);
      expect(c.end).toBeLessThanOrEqual(20.0001);
    }
    expect(cues[0].start).toBe(10);
    expect(cues.at(-1)?.end).toBeCloseTo(20, 5);
    expect(cuesOf("", 0, 5)).toEqual([]);
    expect(cuesOf("hello", 5, 5)).toEqual([]);
  });
});

describe("buildAss", () => {
  const sorani = "ئەمە دەقێکی کوردییە";
  const ass = buildAss({ W: 1080, H: 1920, duration: 30, cues: [{ start: 1, end: 3.5, text: sorani }], texts: [{ text: "Sale {50%}", at: "top", from: 0, to: 5 }, { text: "late", at: "bottom", from: 40 }] });

  it("has the frame size, the Arabic font, and the Sorani words as they are", () => {
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("IBM Plex Sans Arabic");
    expect(ass).toContain(`Dialogue: 0,0:00:01.00,0:00:03.50,Sub,,0,0,0,,${sorani}`);
  });

  it("puts a text in its place, strips override braces, and drops a text that starts after the end", () => {
    expect(ass).toContain("Top,,0,0,0,,Sale 50%");
    expect(ass).not.toContain("late");
  });

  it("escapes what ass would read as a command", () => {
    expect(assText("a{\\b1}b\nc")).toBe("a/b1b\\Nc");
    expect(assText("{x}")).toBe("x");
  });
});
