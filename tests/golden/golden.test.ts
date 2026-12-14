import { describe, expect, it, vi } from "vitest";

import { CASES } from "./cases";
import { installMemoryDb, runGolden, scriptedModel } from "./harness";

// The golden conversations with a scripted model: the real prompt, tools and loop, and the guard on the closing answer. The same cases run with
// the real model before a deploy: npx tsx scripts/golden.mts.

installMemoryDb();
// A test never reaches the network, whatever a tool tries.
vi.stubGlobal("fetch", async () => {
  throw new Error("no network in tests");
});

describe("golden conversations", () => {
  for (const c of CASES) {
    it(c.name, { timeout: 30_000 }, async () => {
      const model = scriptedModel(c.script);
      const r = await runGolden(c, model.step);
      expect(r.faults).toEqual([]);
      expect(r.guard).toEqual(c.guard ?? []);
      // A clean answer costs no further model call; a hit costs at most one.
      expect(model.left()).toBe(0);
      expect(r.modelCalls).toBe(c.script.length);
      // The screen got the checked answer only, never the first version of it.
      expect(r.shown.at(-1)).toBe(r.answer);
      const last = c.script.at(-1)!;
      if (c.guard && c.script.length > 1 && last !== "fail") {
        const wrong = c.script.at(-2) as { text: string };
        expect(r.shown.join("\n")).not.toContain(wrong.text);
        expect(r.answer).toBe(last.text);
      }
    });
  }

  it("are about twenty, each with its own name", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(CASES.map((c) => c.name)).size).toBe(CASES.length);
  });
});

describe("the rewrite of a turn", () => {
  const byName = (n: string) => CASES.find((c) => c.name === n)!;

  it("asks the same model with the conversation, the wrong answer and the facts, and is charged to the turn", async () => {
    const c = byName("failed-post-is-told");
    const model = scriptedModel(c.script);
    const r = await runGolden(c, model.step);
    const [, answered, rewrite] = model.asked;
    expect(rewrite.model).toBe(answered.model);
    // The person is waiting: the rewrite gets its own short time, not what is left of the turn.
    expect(rewrite.deadlineAt).toBeLessThanOrEqual(Date.now() + 25_000);
    expect(answered.deadlineAt).toBeGreaterThan(rewrite.deadlineAt);
    expect(rewrite.tools).toEqual(answered.tools);
    expect(rewrite.messages.slice(0, answered.messages.length)).toEqual(answered.messages);
    expect(rewrite.messages.at(-2)).toEqual({ role: "assistant", content: "Done! Your video has been posted on Instagram." });
    expect(String(rewrite.messages.at(-1)!.content)).toContain("post_now: NOT done");
    const single = byName("no-tool-names");
    const one = await runGolden(single, scriptedModel(single.script).step);
    expect(r.costMicro).toBe(one.costMicro * 3);
  });

  it("keeps the first answer and adds the honest line when the rewrite fails", async () => {
    const c = byName("delete-waits");
    const r = await runGolden(c, scriptedModel(c.script).step);
    expect(r.answer).toBe("Done, the Red Scarf has been deleted.\n\nThis is not done yet: it is waiting for your confirmation or choice on the screen.");
  });
});
