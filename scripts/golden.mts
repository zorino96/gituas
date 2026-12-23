// The golden conversations (tests/golden/cases.ts) with the REAL model: the mistakes found in real chats, replayed before a deploy.
//
//   npx tsx scripts/golden.mts                    every case
//   npx tsx scripts/golden.mts --only=comments    the cases whose name holds this word
//   npx tsx scripts/golden.mts --shard=1/4        every fourth case, starting at the first: four of these side by side are the whole set
//   npx tsx scripts/golden.mts --scripted         no model at all: checks this script itself, free
//
// The real system prompt, tool list and loop run with the chat's own model client. There is no database (a small one in memory) and the tools are
// fakes: nothing is posted, sent, stored or charged to a workspace. A case that fails is tried once more. Exit 0 = all passed, 1 = a fault,
// 2 = no key. Prints one line per case and the cost.
//
// Environment (names only): KURDGG_API_KEY; and as in production KURDGG_BASE_URL, KURDGG_MODEL, ANTHROPIC_WORKSPACE_ID and the on/off
// switches (YOUTUBE_PUBLIC, TELEGRAM_ENABLED …): the prompt and the tool list follow them, so without them another product is tested.

import { CASES } from "../tests/golden/cases";
import { installMemoryDb, runGolden, scriptedModel, type GoldenResult } from "../tests/golden/harness";

const scripted = process.argv.includes("--scripted");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const shard = /^--shard=(\d+)\/(\d+)$/.exec(process.argv.find((a) => a.startsWith("--shard=")) ?? "");
const cases = CASES.filter((c) => !only || c.name.includes(only)).filter((_, i) => !shard || i % Number(shard[2]) === Number(shard[1]) - 1);
if (!cases.length) {
  console.error(`No case is named like "${only}".`);
  process.exit(1);
}
if (!scripted && !process.env.KURDGG_API_KEY?.trim()) {
  console.error("KURDGG_API_KEY is not set: run this with the production environment (see the top of this file).");
  process.exit(2);
}
installMemoryDb();
// The chat's other providers are left out: the model that serves the owners is the one to test, and a silent fall-back would pass for it.
process.env.AI_FALLBACK_ENABLED = "0";

const { chatStep } = await import("../src/lib/ai/chat");
const run = (c: (typeof CASES)[number]): Promise<GoldenResult> => runGolden(c, scripted ? scriptedModel(c.script).step : chatStep);

let failed = 0;
let cost = 0;
const models = new Set<string>();
for (const c of cases) {
  let r = await run(c);
  cost += r.costMicro;
  let again = false;
  if (r.faults.length) {
    again = true;
    console.log(`again  ${c.name}: ${r.faults.join("; ")}`);
    r = await run(c);
    cost += r.costMicro;
  }
  r.models.forEach((m) => models.add(m));
  const ok = !r.faults.length;
  if (!ok) failed++;
  const notes = [again && ok ? "second try" : "", r.guard.length ? `guard put right: ${r.guard.join(", ")}` : "", ...r.faults].filter(Boolean).join("; ");
  console.log(`${ok ? "pass " : "FAULT"}  ${c.name}  (${r.modelCalls} model calls, $${(r.costMicro / 1e6).toFixed(4)})${notes ? `  ${notes}` : ""}`);
  if (!ok) console.log(`       answer: ${r.answer.replace(/\s+/g, " ").slice(0, 400)}`);
}
console.log(`\n${cases.length - failed} of ${cases.length} passed, model ${[...models].join(", ") || "none"}, cost $${(cost / 1e6).toFixed(4)} at list prices.`);
process.exit(failed ? 1 : 0);
