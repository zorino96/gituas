// A call that was turned back gets one log line and one count the watch reads (lib/ops/refusals.ts). Many refusals leave no audit row (nothing
// was done), and on 29 December 2026 that hid for hours why a story would not go out. Both hold the tool's name and which refusal it was:
// never a value, a text, an account name or an address. The count also keeps the workspace id. A refusal only our own fault can cause is
// also told to the platform owner at once (lib/ops/fault.ts).
import { mcpWords } from "@/lib/i18n/mcp-words";
import { reportedThisHour, reportFault } from "@/lib/ops/fault";
import { countRefusal } from "@/lib/ops/refusals";
import { OURS } from "@/lib/ops/signals";

const NAME = new Map(Object.entries(mcpWords("en").refuse).flatMap(([k, v]) => (typeof v === "string" ? [[v, k] as const] : [])));

/** Sentences that carry a number or a platform, and those written outside mcp-words. The first that fits names the refusal. */
const OTHERS: readonly (readonly [string, RegExp])[] = [
  ["role", /workspace role may not use/],
  ["notConnected", /is not connected to this workspace|^No account is connected/],
  ["limit", /limit is reached|free plan's|This plan allows \d|larger than the \d+ MB|file is too large\. The limit|customer files today|^Too many links/],
  ["soon", /coming soon/i],
  ["unfit", /^Those arguments do not fit this tool/],
  ["unavailable", /^(Could not |Checking the rule took too long)/],
];

const UNFIT = "Input validation error";
const fieldsOf = (text: string): string[] => [...new Set([...text.matchAll(/ at ([\w.[\]]{1,60})$/gm)].map((m) => m[1]))].slice(0, 6);
const atFields = (fields: readonly string[]): string => `arguments at ${fields.join(", ") || "the top level"}`;

function nameOf(text: string): string {
  if (text.includes(UNFIT)) return atFields(fieldsOf(text));
  return NAME.get(text) ?? OTHERS.find(([, words]) => words.test(text))?.[0] ?? "in other words";
}

export const refusalLine = (tool: string, text: string): string => `mcp ${tool} refused: ${nameOf(text)}`;

function tellIfOurs(tool: string, name: string, tenantId: string): void {
  // A write that failed was already told from its audit row (tools/write-support.ts): one failure, one notice.
  if (name === "internal" && reportedThisHour(`mcp ${tool} error`)) return;
  if (OURS.has(name)) reportFault({ key: `mcp ${tool} ${name}`, text: `کارێکی بەرنامەی AI (${tool}) بەهۆی هەڵەی خۆمانەوە سەرنەکەوت.`, tenantId });
}

/** `args`: the tool's own argument names. Only those are counted, so a key somebody made up is never kept. Never waits and never throws. */
export function noteRefusal(tool: string, text: string, tenantId: string, args: readonly string[]): void {
  console.warn(refusalLine(tool, text));
  const name = text.includes(UNFIT) ? atFields([...new Set(fieldsOf(text).map((f) => f.split(/[.[]/)[0]))].filter((f) => args.includes(f)).sort()) : nameOf(text);
  void countRefusal(tool, name, tenantId);
  tellIfOurs(tool, name, tenantId);
}

/** A tool that threw instead of answering. */
export function noteCrash(tool: string, tenantId: string): void {
  console.warn(`mcp ${tool} refused: crashed`);
  void countRefusal(tool, "crashed", tenantId);
  tellIfOurs(tool, "crashed", tenantId);
}
