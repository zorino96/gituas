// The chat's video editor, the pure part: what ffmpeg is asked to do for an edit, built as plain argument lists and text so it can be tested
// without ffmpeg (tests/videoedit/edit-plan.test.ts). adfilm/edit.mjs runs these on the GitHub runner. Nothing here reads a file or the network.
//
// An edit is two passes. Pass 1 (base) cuts, joins, resizes and speeds up the owner's clips into one file that still has the original
// sound. Pass 2 (finish) is only run when there is something to lay on top: text, subtitles, a logo, music, or muting while subtitles needed
// the sound. Subtitles are timed against the base file, so they follow the cuts and the speed.

export const LIMITS = {
  /** The seconds of the finished video. */
  outSeconds: 300,
  /** The seconds of the pieces before speed is applied. */
  inSeconds: 300,
  /** The longest side of the finished video. */
  longSide: 1920,
  /** The shortest side of the finished video. */
  shortSide: 1080,
  fps: 30,
  /** The audio is cut into pieces of about this many seconds for the speech reader. */
  chunkTarget: 10,
  chunkMin: 5,
  chunkMax: 12,
  maxChunks: 40,
};

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The facts of a file from `ffprobe -print_format json -show_streams -show_format`. Never throws: a file with no picture has width 0. */
export function parseProbe(raw) {
  const j = typeof raw === "string" ? safeJson(raw) : raw;
  const streams = Array.isArray(j?.streams) ? j.streams : [];
  const v = streams.find((s) => s?.codec_type === "video" && num(s.width) > 0);
  const hasAudio = streams.some((s) => s?.codec_type === "audio");
  let rotation = 0;
  if (v) {
    const side = Array.isArray(v.side_data_list) ? v.side_data_list.find((d) => d && d.rotation !== undefined) : null;
    rotation = num(side?.rotation, num(Number(v.tags?.rotate), 0));
  }
  const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  const w = num(v?.width);
  const h = num(v?.height);
  return {
    // The picture as it is SHOWN: a phone video stored sideways is turned by ffmpeg before the filters see it.
    width: turned ? h : w,
    height: turned ? w : h,
    duration: num(Number(j?.format?.duration), num(Number(v?.duration), 0)),
    hasAudio,
  };
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** The size of the finished video. */
export function geometry(shape, first) {
  if (shape === "vertical") return { W: 1080, H: 1920 };
  if (shape === "square") return { W: 1080, H: 1080 };
  if (shape === "wide") return { W: 1920, H: 1080 };
  const w = Math.max(2, first.width);
  const h = Math.max(2, first.height);
  const k = Math.min(1, LIMITS.longSide / Math.max(w, h), LIMITS.shortSide / Math.min(w, h));
  return { W: even(w * k), H: even(h * k) };
}

/**
 * The pieces, clamped to the real length of each file. `clips[i]` = {from?, to?}; `probes[i]` = the file's facts. A piece that is empty after
 * clamping is dropped. Returns {pieces: [{src, from, to}], seconds} where seconds is the length before speed.
 */
export function pieces(clips, probes) {
  const out = [];
  let seconds = 0;
  clips.forEach((c, i) => {
    const p = probes[i];
    const len = p?.duration ?? 0;
    if (!(len > 0)) return;
    const from = Math.min(Math.max(0, num(c.from, 0)), len);
    const to = Math.min(c.to === undefined ? len : Math.max(0, num(c.to, len)), len);
    if (to - from < 0.1) return;
    out.push({ src: i, from, to });
    seconds += to - from;
  });
  return { pieces: out, seconds };
}

/** atempo only takes 0.5 to 2 per step: a bigger or smaller speed is a chain of steps. */
export function atempoChain(speed) {
  const steps = [];
  let s = speed;
  while (s > 2.0001) {
    steps.push(2);
    s /= 2;
  }
  while (s < 0.4999) {
    steps.push(0.5);
    s /= 0.5;
  }
  steps.push(Math.round(s * 10000) / 10000);
  return steps.map((x) => `atempo=${x}`).join(",");
}

const fmt = (n) => String(Math.round(n * 1000) / 1000);

/** How one piece is fitted to the finished frame. */
function fitFilter(label, i, p, W, H, fit) {
  const same = Math.abs(p.width / p.height - W / H) < 0.01;
  const base = `[${label}]fps=${LIMITS.fps},setpts=PTS-STARTPTS`;
  if (same) return `${base},scale=${W}:${H},setsar=1,format=yuv420p[v${i}]`;
  if (fit === "blur") {
    return (
      `${base},split=2[s${i}a][s${i}b];` +
      `[s${i}a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:3[bg${i}];` +
      `[s${i}b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg${i}];` +
      `[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v${i}]`
    );
  }
  return `${base},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=yuv420p[v${i}]`;
}

/**
 * Pass 1: the pieces cut, joined, fitted to the frame and sped up. `files[src]` = the downloaded file of each clip. `keepSound` false drops
 * the audio (a muted edit with nothing else to add). Returns the ffmpeg arguments (without the program name).
 */
export function baseArgs({ files, probes, list, geo, fit, speed, keepSound, out }) {
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"];
  list.forEach((p) => args.push("-ss", fmt(p.from), "-t", fmt(p.to - p.from), "-i", files[p.src]));
  const parts = [];
  list.forEach((p, i) => {
    const probe = probes[p.src];
    parts.push(fitFilter(`${i}:v`, i, probe, geo.W, geo.H, fit));
    const d = fmt(p.to - p.from);
    // A result with no sound has no audio chains at all (an output label nobody reads is an error in ffmpeg).
    if (!keepSound) return;
    if (probe.hasAudio) parts.push(`[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,atrim=duration=${d}[a${i}]`);
    else parts.push(`anullsrc=r=44100:cl=stereo:d=${d},asetpts=PTS-STARTPTS[a${i}]`);
  });
  const ins = list.map((_, i) => (keepSound ? `[v${i}][a${i}]` : `[v${i}]`)).join("");
  parts.push(`${ins}concat=n=${list.length}:v=1:a=${keepSound ? 1 : 0}[vc]${keepSound ? "[ac]" : ""}`);
  const fast = speed && Math.abs(speed - 1) > 0.001;
  parts.push(fast ? `[vc]setpts=PTS/${fmt(speed)}[vo]` : "[vc]null[vo]");
  if (keepSound) parts.push(fast ? `[ac]${atempoChain(speed)}[ao]` : "[ac]anull[ao]");
  args.push("-filter_complex", parts.join(";"), "-map", "[vo]");
  if (keepSound) args.push("-map", "[ao]", "-c:a", "aac", "-b:a", "160k");
  else args.push("-an");
  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(LIMITS.fps), "-t", String(LIMITS.outSeconds + 1), "-movflags", "+faststart", out);
  return args;
}

/** Whether anything is laid over the base file. */
export function needsFinish(spec, hasCues) {
  return !!(hasCues || (spec.text && spec.text.length) || spec.logo || spec.music || (spec.mute && spec.subtitles));
}

/** The corner a logo goes to, as overlay coordinates. */
function corner(c, margin) {
  const x = c.endsWith("left") ? `${margin}` : `W-w-${margin}`;
  const y = c.startsWith("top") ? `${margin}` : `H-h-${margin}`;
  return `x=${x}:y=${y}`;
}

/**
 * Pass 2: lays the subtitles and texts (one .ass file), the logo and the music over the base file. `i` = {base, ass?, logo?, bed?};
 * `geo` the frame; `hasSound` whether the base file has sound; `spec.mute` means the original sound is not kept.
 */
export function finishArgs({ i, geo, spec, hasSound, duration, fontsDir, out }) {
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", i.base];
  let n = 1;
  const logoIdx = i.logo ? n++ : -1;
  const bedIdx = i.bed ? n++ : -1;
  if (i.logo) args.push("-i", i.logo);
  if (i.bed) args.push("-i", i.bed);
  const parts = [];
  let v = "0:v";
  if (i.ass) {
    parts.push(`[${v}]ass=${i.ass}:fontsdir=${fontsDir}[vs]`);
    v = "vs";
  }
  if (i.logo) {
    const m = Math.round(Math.min(geo.W, geo.H) * 0.04);
    parts.push(`[${logoIdx}:v]scale='min(iw,${Math.round(geo.W * 0.22)})':-2[lg]`);
    parts.push(`[${v}][lg]overlay=${corner(spec.logo.corner, m)}[vl]`);
    v = "vl";
  }
  const keep = hasSound && !spec.mute;
  let audio = null;
  if (i.bed && keep) {
    parts.push(`[${bedIdx}:a]volume=0.3[bed]`);
    parts.push(`[0:a][bed]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[ao]`);
    audio = "[ao]";
  } else if (i.bed) {
    const fadeAt = Math.max(0, duration - 1.5);
    parts.push(`[${bedIdx}:a]volume=0.9,atrim=duration=${fmt(duration)},afade=t=out:st=${fmt(fadeAt)}:d=1.5[ao]`);
    audio = "[ao]";
  }
  if (parts.length) args.push("-filter_complex", parts.join(";"));
  args.push("-map", v === "0:v" ? "0:v" : `[${v}]`);
  if (audio) args.push("-map", audio, "-c:a", "aac", "-b:a", "160k");
  else if (keep) args.push("-map", "0:a", "-c:a", "copy");
  else args.push("-an");
  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-t", fmt(duration + 0.05), "-movflags", "+faststart", out);
  return args;
}

// ---- speech: pieces of audio, and cues ----------------------------------------------------------------------

/** The silences ffmpeg's silencedetect printed: [{start, end}]. */
export function parseSilences(stderr) {
  const out = [];
  let start = null;
  for (const line of String(stderr).split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) start = Number(s[1]);
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (e && start !== null) {
      out.push({ start: Math.max(0, start), end: Number(e[1]) });
      start = null;
    }
  }
  return out;
}

/**
 * Cuts [0, duration] into pieces of about chunkTarget seconds, each cut in the middle of a silence when there is one between chunkMin and
 * chunkMax seconds from the start of the piece. Returns [{start, end}] and never more than maxChunks (a longer video is read in its first part).
 */
export function planChunks(duration, silences, o = {}) {
  const target = o.target ?? LIMITS.chunkTarget;
  const min = o.min ?? LIMITS.chunkMin;
  const max = o.max ?? LIMITS.chunkMax;
  const cap = o.maxChunks ?? LIMITS.maxChunks;
  const out = [];
  let t = 0;
  while (t < duration - 0.3 && out.length < cap) {
    if (duration - t <= max) {
      out.push({ start: t, end: duration });
      break;
    }
    let cut = t + target;
    let best = Infinity;
    for (const s of silences) {
      const mid = (s.start + s.end) / 2;
      if (mid >= t + min && mid <= t + max && Math.abs(mid - (t + target)) < best) {
        best = Math.abs(mid - (t + target));
        cut = mid;
      }
    }
    out.push({ start: t, end: cut });
    t = cut;
  }
  return out;
}

/**
 * One chunk's text becomes caption cues: short lines (at most `maxWords` words and `maxChars` letters), timed in proportion to their
 * length inside the chunk's own time. Real word times are not known, so a cue can be a little early or late within its chunk.
 */
export function cuesOf(text, start, end, o = {}) {
  const maxWords = o.maxWords ?? 7;
  const maxChars = o.maxChars ?? 42;
  const words = String(text).split(/\s+/).filter(Boolean);
  if (!words.length || !(end > start)) return [];
  const lines = [];
  let cur = [];
  for (const w of words) {
    const next = [...cur, w].join(" ");
    if (cur.length && (cur.length >= maxWords || next.length > maxChars)) {
      lines.push(cur.join(" "));
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) lines.push(cur.join(" "));
  const total = lines.reduce((a, l) => a + l.length + 1, 0);
  let t = start;
  return lines.map((l) => {
    const d = ((l.length + 1) / total) * (end - start);
    const cue = { start: t, end: Math.min(end, t + d), text: l };
    t += d;
    return cue;
  });
}

// ---- the .ass file (subtitles and texts) ----------------------------------------------------------------------

const clockAss = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};

/** Text for an .ass line: no override braces, no stray backslashes, line breaks as \N. */
export function assText(t) {
  return String(t)
    .replace(/[{}]/g, "")
    .replace(/\\/g, "/")
    .replace(/\r?\n/g, "\\N")
    .trim();
}

/**
 * The .ass file: subtitle cues at the bottom, texts at the top, middle or bottom. The font is IBM Plex Sans Arabic (adfilm/assets/fonts),
 * which draws Sorani and Arabic; libass shapes and orders right-to-left text itself, so the text is written as it is.
 * `texts` = [{text, at, from?, to?}], `cues` = [{start, end, text}].
 */
export function buildAss({ W, H, cues, texts, duration }) {
  const side = Math.min(W, H);
  const subSize = Math.round(side * 0.058);
  const textSize = Math.round(side * 0.072);
  const subMargin = Math.round(H * (H > W ? 0.14 : 0.07));
  const edge = Math.round(H * 0.07);
  const style = (name, size, align, marginV, bold) =>
    `Style: ${name},IBM Plex Sans Arabic,${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,${bold ? -1 : 0},0,0,0,100,100,0,0,1,${Math.max(2, Math.round(size / 16))},0,${align},${Math.round(W * 0.05)},${Math.round(W * 0.05)},${marginV},1`;
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
    style("Sub", subSize, 2, subMargin, true),
    style("Top", textSize, 8, edge, true),
    style("Middle", textSize, 5, 0, true),
    // A text at the bottom sits above the subtitles when there are any.
    style("Bottom", textSize, 2, cues && cues.length ? subMargin + Math.round(subSize * 2.4) : edge + Math.round(H * 0.04), true),
    "",
    "[Events]",
    "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
  ];
  const ev = (style, from, to, text) => `Dialogue: 0,${clockAss(from)},${clockAss(to)},${style},,0,0,0,,${assText(text)}`;
  for (const c of cues ?? []) if (c.text && c.end > c.start) lines.push(ev("Sub", c.start, Math.min(c.end, duration), c.text));
  for (const t of texts ?? []) {
    const from = Math.max(0, num(t.from, 0));
    const to = Math.min(duration, t.to === undefined ? duration : num(t.to, duration));
    if (to > from && t.text) lines.push(ev(t.at === "top" ? "Top" : t.at === "middle" ? "Middle" : "Bottom", from, to, t.text));
  }
  return lines.join("\n") + "\n";
}

/** The names of the failures a runner reports (src/lib/videoedit/spec.ts EDIT_FAIL_CODES). */
export const FAIL = { toolong: "toolong", nofile: "nofile", badfile: "badfile", failed: "failed" };
