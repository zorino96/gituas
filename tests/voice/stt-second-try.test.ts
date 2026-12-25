import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPENROUTER_FEE } from "@/lib/ai/models";
import { RENDER_USD } from "@/lib/billing/economics";
import { readAudio, STT_BUDGET_MS, STT_SLOW_MS } from "@/lib/voice/stt";

// Reading a voice note when something goes wrong: Gemini is asked a second time before the old Pawan engine, a slow try gets the
// next one beside it, everything ends inside the budget, and every try that was paid for is counted.

const AUDIO = Buffer.from("fake-audio-bytes");
const ENV = { OPENROUTER_API_KEY: "or-key", PAWAN_API_KEY: "pawan-key" };
const NOTE = RENDER_USD.note;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const gemini = (text: string, cost?: number) => json({ choices: [{ message: { content: text } }], ...(cost === undefined ? {} : { usage: { cost } }) });
const pawan = (text: string) => json({ text });
const broken = () => json({ error: { type: "server_error" } }, 502);
const offline = () => Promise.reject(new TypeError("fetch failed"));

type Answer = (signal: AbortSignal) => Promise<Response> | Response;
const after = (ms: number, res: () => Response): Answer => (signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(res()), ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });
const never: Answer = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

/** The engines answer in the order given; `calls` notes who was asked and when, `signals` whether each try was stopped. */
function engines(gems: Answer[], pawans: Answer[] = []) {
  const started = Date.now();
  const calls: [string, number][] = [];
  const signals: AbortSignal[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const who = String(url).includes("openrouter.ai") ? "gemini" : "pawan";
      calls.push([who, Date.now() - started]);
      signals.push(init!.signal!);
      const answer = (who === "gemini" ? gems : pawans).shift();
      if (!answer) throw new Error(`one ${who} try too many`);
      return answer(init!.signal!);
    }),
  );
  return { calls, signals };
}

/** Runs the reading to its end on the fake clock and says how long it took. */
async function read(env: Record<string, string | undefined> = ENV) {
  const started = Date.now();
  let took = -1;
  const p = readAudio(AUDIO, "audio/ogg", env).then((r) => ((took = Date.now() - started), r));
  await vi.advanceTimersByTimeAsync(STT_BUDGET_MS + 2_000);
  const r = await p;
  return { ...r, took };
}

beforeEach(() => {
  // The engines read their keys from the process, whatever env the order is taken from.
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  for (const k of ["OPENROUTER_ENABLED", "STT_ORDER", "STT_PROVIDER", "STT_MODEL"]) vi.stubEnv(k, "");
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a second try for a voice note", () => {
  it("the first try fails and the second answers, at once", async () => {
    const seen = engines([broken, () => gemini("words", 0.002)]);
    const r = await read();
    expect(r.heard).toMatchObject({ text: "words", engine: "gemini38", costUsd: 0.002 * (1 + OPENROUTER_FEE) });
    expect(r.took).toBe(0);
    expect(seen.calls).toEqual([["gemini", 0], ["gemini", 0]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an answer without any choice is a failed try, and it was paid for", async () => {
    const seen = engines([() => json({ error: { message: "upstream" } }), () => gemini("words", 0.002)]);
    const r = await read();
    expect(r.heard?.costUsd).toBeCloseTo(0.002 * (1 + OPENROUTER_FEE) + NOTE, 9);
    expect(seen.calls).toHaveLength(2);
  });

  it("a slow first try gets a second beside it; the second answers first and the first is stopped and counted", async () => {
    const seen = engines([never, after(1_000, () => gemini("second", 0.002))]);
    const r = await read();
    expect(r.heard?.text).toBe("second");
    expect(r.heard?.costUsd).toBeCloseTo(0.002 * (1 + OPENROUTER_FEE) + NOTE, 9);
    expect(seen.calls).toEqual([["gemini", 0], ["gemini", STT_SLOW_MS]]);
    expect(r.took).toBe(STT_SLOW_MS + 1_000);
    expect(seen.signals[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a slow first try that still answers first wins, and the second is stopped and counted", async () => {
    const seen = engines([after(13_000, () => gemini("first", 0.002)), never]);
    const r = await read();
    expect(r.heard?.text).toBe("first");
    expect(r.heard?.costUsd).toBeCloseTo(0.002 * (1 + OPENROUTER_FEE) + NOTE, 9);
    expect(seen.signals[1].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("both Gemini tries fail and Pawan answers; a refusal or no connection costs nothing", async () => {
    const seen = engines([broken, offline], [() => pawan("from pawan")]);
    const r = await read();
    expect(r.heard).toMatchObject({ text: "from pawan", engine: "pawan-asr", costUsd: NOTE });
    expect(seen.calls.map((c) => c[0])).toEqual(["gemini", "gemini", "pawan"]);
  });

  it("when the first try times out the fallback keeps the time it had before: it starts at 15 s", async () => {
    const seen = engines([never, never], [after(9_000, () => pawan("late but heard"))]);
    const r = await read();
    expect(seen.calls).toEqual([["gemini", 0], ["gemini", 12_000], ["pawan", 15_000]]);
    expect(r.heard?.text).toBe("late but heard");
    // Its own reading, the try that timed out and the one left behind.
    expect(r.heard?.costUsd).toBeCloseTo(3 * NOTE, 9);
    expect(r.took).toBe(24_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a first try that fails late and a second that hangs still leave Pawan its full time", async () => {
    const seen = engines([after(11_000, broken), never], [after(6_000, () => pawan("heard"))]);
    const r = await read();
    expect(seen.calls).toEqual([["gemini", 0], ["gemini", 11_000], ["pawan", STT_BUDGET_MS - 10_000]]);
    expect(r.heard?.text).toBe("heard");
    expect(r.took).toBe(24_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("says silent only when an engine really answered with no words", async () => {
    engines([never, never], [never]);
    expect((await read()).silent).toBe(false);
    engines([broken, broken], [offline]);
    expect((await read()).silent).toBe(false);
    engines([() => gemini("", 0.001)], [never]);
    expect(await read()).toMatchObject({ heard: null, silent: true });
  });

  it("all fail: nothing is heard and nothing was paid", async () => {
    const seen = engines([broken, broken], [offline]);
    const r = await read();
    expect(r).toMatchObject({ heard: null, unheardUsd: 0 });
    expect(seen.calls).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("all too slow: it ends inside the budget and each try is counted", async () => {
    const seen = engines([never, never], [never]);
    const r = await read();
    expect(r.heard).toBeNull();
    expect(r.unheardUsd).toBeCloseTo(3 * NOTE, 9);
    expect(r.took).toBeLessThanOrEqual(STT_BUDGET_MS);
    expect(seen.signals.every((s) => s.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("silence: Gemini is not asked twice, Pawan is asked, and both are counted", async () => {
    const seen = engines([() => gemini("", 0.0015)], [() => pawan("")]);
    const r = await read();
    expect(r.heard).toBeNull();
    expect(r.unheardUsd).toBeCloseTo(0.0015 * (1 + OPENROUTER_FEE) + NOTE, 9);
    expect(seen.calls.map((c) => c[0])).toEqual(["gemini", "pawan"]);
  });

  it("silence after a failed first try still goes to Pawan", async () => {
    const seen = engines([broken, () => gemini("", 0.001)], [() => pawan("heard")]);
    const r = await read();
    expect(r.heard?.text).toBe("heard");
    expect(r.heard?.costUsd).toBeCloseTo(0.001 * (1 + OPENROUTER_FEE) + NOTE, 9);
    expect(seen.calls).toHaveLength(3);
  });

  it("an STT_ORDER the owner wrote is followed as written", async () => {
    const seen = engines([broken], [() => pawan("ok")]);
    await read({ ...ENV, STT_ORDER: "gemini38,pawan-asr" });
    expect(seen.calls.map((c) => c[0])).toEqual(["gemini", "pawan"]);
  });

  it("two readings at once do not share their tries or their costs", async () => {
    engines([broken, () => gemini("one", 0.001), () => gemini("two", 0.003)]);
    const a = readAudio(AUDIO, "audio/ogg", ENV);
    const b = readAudio(AUDIO, "audio/ogg", ENV);
    await vi.advanceTimersByTimeAsync(10);
    const [x, y] = await Promise.all([a, b]);
    expect([x.heard?.text, y.heard?.text].sort()).toEqual(["one", "two"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
