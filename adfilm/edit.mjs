// The chat's video editor, run by .github/workflows/reel.yml (the same runner that draws the AI video ads). Five steps, so the video decoders
// (which read files the shops uploaded) never share a process or an environment with the secret:
//
//   node edit.mjs fetch        (has CRON_SECRET)  claims waiting edits, downloads the clips and the logo, checks what they really are
//   node edit.mjs prep         (NO secrets)       looks at the files (ffprobe), cuts, joins, resizes and speeds up into base.mp4,
//                                                 cuts the speech into small audio pieces when subtitles are asked, makes the music bed
//   node edit.mjs transcribe   (has CRON_SECRET)  sends each audio piece to the app to be read (the app holds the speech keys and counts the cost),
//                                                 gets the subtitle lines back, translated when asked
//   node edit.mjs render       (NO secrets)       lays subtitles, texts, logo and music over base.mp4 -> final.mp4
//   node edit.mjs upload       (has CRON_SECRET)  uploads final.mp4 with the one-file address the app signed, and reports
//
// Never prints a token: Actions logs are public. The pure parts (ffmpeg arguments, the .ass file, the speech pieces) are in edit-plan.mjs.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { baseArgs, buildAss, cuesOf, finishArgs, geometry, LIMITS, needsFinish, parseProbe, parseSilences, pieces, planChunks } from "./edit-plan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "out-edit");
const MANIFEST = path.join(OUT, "manifest.json");
const FONTS = path.join(HERE, "assets", "fonts");
const BASE = (process.env.APP_URL || "https://gituas.com").replace(/\/$/, "");
const PYTHON = process.env.PYTHON || "python3";
/** The owner's own files (the app accepts up to 40 MB; a little room). */
const MAX_FILE = 45 * 1024 * 1024;
const BLOB_SUFFIX = ".public.blob.vercel-storage.com";
const MEDIA_HOST = "media.gituas.com";
/** One ffmpeg call may take this long. */
const FFMPEG_MS = 12 * 60 * 1000;

const mode = process.argv[2];
if (!["fetch", "prep", "transcribe", "render", "upload"].includes(mode ?? "")) {
  console.log("usage: node edit.mjs fetch | prep | transcribe | render | upload");
  process.exit(2);
}

/** What a file really is, from its first bytes: the name and the declared type are the owner's word, not ours. */
function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (buf.length >= 12 && ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(buf.toString("latin1", 4, 8))) return "mp4";
  return null;
}

/** Only our own storage (R2, or the old Blob store) and our own domain. */
function allowed(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    return u.origin === BASE || u.hostname === MEDIA_HOST || u.hostname.endsWith(BLOB_SUFFIX);
  } catch {
    return false;
  }
}

/** Downloads one file with a size cap counted while it streams; a redirect is followed only to an allowed place. */
async function download(raw, file, kinds) {
  let url = raw;
  for (let hop = 0; hop < 3; hop++) {
    if (!allowed(url)) throw new Error("file not from our storage");
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = new URL(r.headers.get("location"), url).toString();
      continue;
    }
    if (!r.ok || !r.body) throw new Error(`download answered ${r.status}`);
    const chunks = [];
    let size = 0;
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > MAX_FILE) throw new Error("file too large");
      chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    const kind = sniff(buf);
    if (!kind || !kinds.includes(kind)) throw new Error("file is not what it says it is");
    fs.writeFileSync(file, buf);
    return;
  }
  throw new Error("too many redirects");
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};
const manifest = () => {
  const m = readJson(MANIFEST, []);
  return Array.isArray(m) ? m : [];
};
const dirOf = (job) => path.join(OUT, job.id);
const statusFile = (job) => path.join(dirOf(job), "status.json");
const setStatus = (job, s) => fs.writeFileSync(statusFile(job), JSON.stringify(s));
const statusOf = (job) => readJson(statusFile(job), { ok: false, code: "failed" });

/** A failure the app can word for the owner: one of toolong, nofile, badfile, failed. Never a message that carries a path or a URL. */
class Fail extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code;
  }
}

function run(program, args, cwd, label) {
  const r = spawnSync(program, args, { cwd, encoding: "utf8", timeout: FFMPEG_MS, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8" } });
  if (r.status !== 0) {
    console.log(`${label}: ${program} exited ${r.status}${r.error ? ` (${r.error.code ?? "error"})` : ""}: ${String(r.stderr || "").slice(-300).replace(/\s+/g, " ")}`);
    throw new Fail("failed", `${label} failed`);
  }
  return r;
}

const probe = (file, cwd) => parseProbe(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], cwd, "probe").stdout);

async function report(auth, id, body) {
  const r = await fetch(`${BASE}/api/cron/edit-jobs/${id}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  console.log(`edit ${id}: reported ${body.url ? "done" : `error ${body.code ?? ""}`} (${r.status})`);
}

// ---- fetch -----------------------------------------------------------------------------------------------

async function doFetch() {
  const SECRET = process.env.CRON_SECRET;
  fs.mkdirSync(OUT, { recursive: true });
  if (!SECRET) {
    console.log("CRON_SECRET not set; nothing to do");
    fs.writeFileSync(MANIFEST, "[]");
    return;
  }
  const auth = { Authorization: `Bearer ${SECRET}` };
  const res = await fetch(`${BASE}/api/cron/edit-jobs`, { headers: auth });
  if (!res.ok) {
    console.log(`edit queue answered ${res.status}`);
    process.exit(1);
  }
  const { jobs = [] } = await res.json();
  console.log(`${jobs.length} edit(s) to do`);
  const list = [];
  for (const job of jobs) {
    try {
      const dir = path.join(OUT, job.id);
      fs.mkdirSync(dir, { recursive: true });
      const spec = JSON.parse(JSON.stringify(job.spec ?? {}));
      if (!Array.isArray(spec.clips) || !spec.clips.length) throw new Fail("badfile", "no clips");
      // The same file may be used for several pieces: it is downloaded once.
      const have = new Map();
      for (const c of spec.clips) {
        if (!have.has(c.url)) {
          const rel = `in-${have.size}.mp4`;
          try {
            await download(c.url, path.join(dir, rel), ["mp4"]);
          } catch (e) {
            console.log(`edit ${job.id}: a clip could not be fetched (${String(e?.message ?? e).slice(0, 80)})`);
            throw new Fail(/too large/.test(String(e?.message)) ? "toolong" : "nofile");
          }
          have.set(c.url, rel);
        }
        c.file = have.get(c.url);
        delete c.url;
      }
      if (spec.logo?.url) {
        try {
          await download(spec.logo.url, path.join(dir, "logo.png"), ["png", "jpeg", "webp"]);
          spec.logo = { corner: spec.logo.corner, file: "logo.png" };
        } catch {
          // The logo is a nicety: the edit goes on without it.
          console.log(`edit ${job.id}: logo skipped`);
          delete spec.logo;
        }
      }
      fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(spec));
      list.push({ id: job.id, pathname: job.pathname, uploadUrl: job.uploadUrl, url: job.url });
    } catch (e) {
      const code = e instanceof Fail ? e.code : "failed";
      console.log(`edit ${job.id}: failed (${code})`);
      await report(auth, job.id, { code });
    }
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(list));
}

// ---- prep ------------------------------------------------------------------------------------------------

function doPrep() {
  if (process.env.CRON_SECRET) {
    console.log("the prep step must run without secrets");
    process.exit(1);
  }
  for (const job of manifest()) {
    const dir = dirOf(job);
    try {
      const spec = readJson(path.join(dir, "job.json"), null);
      if (!spec) throw new Fail("failed", "no job");
      const files = spec.clips.map((c) => c.file);
      const uniq = [...new Set(files)];
      const facts = new Map(uniq.map((f) => [f, probe(f, dir)]));
      if ([...facts.values()].some((p) => !(p.width > 0) || !(p.duration > 0))) throw new Fail("nofile", "a file has no picture");
      const probes = files.map((f) => facts.get(f));
      const { pieces: list, seconds } = pieces(spec.clips, probes);
      if (!list.length) throw new Fail("badfile", "nothing left after the cuts");
      if (seconds > LIMITS.inSeconds) throw new Fail("toolong", `${Math.round(seconds)} s in`);
      const speed = typeof spec.speed === "number" ? spec.speed : 1;
      if (seconds / speed > LIMITS.outSeconds) throw new Fail("toolong", `${Math.round(seconds / speed)} s out`);
      const geo = geometry(spec.shape, probes[list[0].src]);
      // A different shape of clip joins the first one's frame without cutting anything off unless the owner asked for the crop.
      const fit = spec.fit ?? (spec.shape ? "crop" : "blur");
      const anySound = list.some((p) => probes[p.src].hasAudio);
      const wantsSubs = !!spec.subtitles && anySound;
      const laterSound = !!(spec.text?.length || spec.logo || spec.music || wantsSubs);
      // Muting is done here when nothing comes after; else the finishing pass keeps the sound until the subtitles have been read.
      const keepSound = !(spec.mute && !laterSound);
      run("ffmpeg", baseArgs({ files, probes, list, geo, fit, speed, keepSound, out: "base.mp4" }), dir, "base");
      const base = probe("base.mp4", dir);
      const plan = { W: geo.W, H: geo.H, duration: base.duration, hasSound: base.hasAudio, chunks: [], wantsSubs, subsAsked: !!spec.subtitles };
      if (spec.music) {
        run(PYTHON, ["bed.py", path.join(dir, "bed.wav"), String(Math.max(1, base.duration)), spec.music], HERE, "music");
        plan.bed = true;
      }
      if (wantsSubs && base.hasAudio) {
        // The speech is cut into pieces of about ten seconds at the quiet places, each a small mono audio file.
        const sil = run("ffmpeg", ["-hide_banner", "-nostdin", "-i", "base.mp4", "-vn", "-af", "silencedetect=noise=-35dB:d=0.3", "-f", "null", "-"], dir, "silence");
        const chunks = planChunks(base.duration, parseSilences(sil.stderr));
        chunks.forEach((c, k) => {
          const name = `chunk-${String(k).padStart(3, "0")}.m4a`;
          run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", String(c.start), "-t", String(c.end - c.start), "-i", "base.mp4", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "32k", name], dir, "chunk");
          plan.chunks.push({ file: name, start: c.start, end: c.end });
        });
      }
      fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan));
      setStatus(job, { ok: true, phase: "prepped" });
      console.log(`edit ${job.id}: base ready (${Math.round(base.duration)} s, ${plan.chunks.length} speech pieces)`);
    } catch (e) {
      const code = e instanceof Fail ? e.code : "failed";
      console.log(`edit ${job.id}: prep failed (${code}) ${e instanceof Fail ? String(e.message).slice(0, 80) : ""}`);
      setStatus(job, { ok: false, code });
    }
  }
}

// ---- transcribe ------------------------------------------------------------------------------------------

async function post(auth, id, body) {
  const r = await fetch(`${BASE}/api/cron/edit-jobs/${id}/transcribe`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function doTranscribe() {
  const SECRET = process.env.CRON_SECRET;
  if (!SECRET) return;
  const auth = { Authorization: `Bearer ${SECRET}` };
  for (const job of manifest()) {
    const dir = dirOf(job);
    if (statusOf(job).ok !== true) continue;
    const plan = readJson(path.join(dir, "plan.json"), null);
    const spec = readJson(path.join(dir, "job.json"), {});
    if (!plan) continue;
    const result = { cues: [], note: plan.subsAsked && !plan.wantsSubs ? "nospeech" : null };
    if (plan.chunks.length) {
      const heard = [];
      let allowanceOut = false;
      for (const c of plan.chunks) {
        try {
          const data = fs.readFileSync(path.join(dir, c.file)).toString("base64");
          const { status, json } = await post(auth, job.id, { kind: "chunk", mime: "audio/mp4", data });
          if (status === 402 || json?.code === "allowance") {
            allowanceOut = true;
            break;
          }
          if (status === 200 && typeof json?.text === "string" && json.text.trim()) heard.push({ start: c.start, end: c.end, text: json.text.trim() });
        } catch {
          // A piece that could not be read leaves a gap in the subtitles, not a failed video.
        }
      }
      let cues = heard.flatMap((h) => cuesOf(h.text, h.start, h.end));
      if (allowanceOut && !cues.length) result.note = "noallowance";
      else if (!cues.length) result.note = "nospeech";
      if (cues.length && spec.translateTo) {
        try {
          const { status, json } = await post(auth, job.id, { kind: "translate", to: spec.translateTo, lines: cues.map((c) => c.text) });
          if (status === 200 && Array.isArray(json?.lines) && json.lines.length === cues.length) cues = cues.map((c, i) => ({ ...c, text: String(json.lines[i] || c.text) }));
          else result.note = "notranslation";
        } catch {
          result.note = "notranslation";
        }
      }
      result.cues = cues;
    }
    fs.writeFileSync(path.join(dir, "cues.json"), JSON.stringify(result));
    console.log(`edit ${job.id}: ${result.cues.length} subtitle line(s)${result.note ? `, note ${result.note}` : ""}`);
  }
}

// ---- render ----------------------------------------------------------------------------------------------

function doRender() {
  if (process.env.CRON_SECRET) {
    console.log("the render step must run without secrets");
    process.exit(1);
  }
  for (const job of manifest()) {
    const dir = dirOf(job);
    if (statusOf(job).ok !== true) continue;
    try {
      const spec = readJson(path.join(dir, "job.json"), {});
      const plan = readJson(path.join(dir, "plan.json"), null);
      const heard = readJson(path.join(dir, "cues.json"), { cues: [], note: null });
      if (!plan) throw new Fail("failed", "no plan");
      const cues = heard.cues ?? [];
      const texts = Array.isArray(spec.text) ? spec.text : [];
      if (needsFinish(spec, cues.length > 0)) {
        const hasAss = cues.length > 0 || texts.length > 0;
        if (hasAss) fs.writeFileSync(path.join(dir, "sub.ass"), buildAss({ W: plan.W, H: plan.H, cues, texts, duration: plan.duration }));
        const logo = spec.logo?.file && fs.existsSync(path.join(dir, spec.logo.file));
        const args = finishArgs({
          i: { base: "base.mp4", ass: hasAss ? "sub.ass" : null, logo: logo ? spec.logo.file : null, bed: plan.bed ? "bed.wav" : null },
          geo: { W: plan.W, H: plan.H },
          spec: { ...spec, logo: logo ? spec.logo : undefined },
          hasSound: plan.hasSound,
          duration: plan.duration,
          // Relative to the job's folder (where ffmpeg runs): nothing in the path needs escaping inside the filter.
          fontsDir: path.relative(dir, FONTS).split(path.sep).join("/"),
          out: "final.mp4",
        });
        run("ffmpeg", args, dir, "finish");
      } else {
        fs.copyFileSync(path.join(dir, "base.mp4"), path.join(dir, "final.mp4"));
      }
      const size = fs.statSync(path.join(dir, "final.mp4")).size;
      setStatus(job, { ok: true, phase: "rendered", note: heard.note ?? null, seconds: Math.round(plan.duration), size });
      console.log(`edit ${job.id}: rendered (${Math.round(plan.duration)} s, ${Math.round(size / 1024)} KB)`);
    } catch (e) {
      const code = e instanceof Fail ? e.code : "failed";
      console.log(`edit ${job.id}: render failed (${code})`);
      setStatus(job, { ok: false, code });
    }
  }
}

// ---- upload ----------------------------------------------------------------------------------------------

async function doUpload() {
  const SECRET = process.env.CRON_SECRET;
  if (!SECRET) {
    console.log("CRON_SECRET not set; nothing to do");
    return;
  }
  const auth = { Authorization: `Bearer ${SECRET}` };
  for (const job of manifest()) {
    try {
      const status = statusOf(job);
      if (status.ok !== true || status.phase !== "rendered") throw new Fail(status.code ?? "failed");
      const file = path.join(dirOf(job), "final.mp4");
      // The one-file address the app signed for this job (R2): a plain PUT.
      const up = await fetch(job.uploadUrl, { method: "PUT", body: fs.readFileSync(file), headers: { "content-type": "video/mp4" } });
      if (!up.ok) throw new Fail("failed", `upload ${up.status}`);
      await report(auth, job.id, { url: job.url, note: status.note ?? undefined, seconds: status.seconds });
    } catch (e) {
      const code = e instanceof Fail ? e.code : "failed";
      console.log(`edit ${job.id}: failed (${code})`);
      await report(auth, job.id, { code });
    }
  }
}

if (mode === "fetch") await doFetch();
else if (mode === "prep") doPrep();
else if (mode === "transcribe") await doTranscribe();
else if (mode === "render") doRender();
else await doUpload();
