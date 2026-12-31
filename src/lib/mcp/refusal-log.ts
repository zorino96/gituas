// A call that was turned back gets one log line and one count the watch reads (lib/ops/refusals.ts). Many refusals leave no audit row (nothing
// was done), and on 29 December 2026 that hid for hours why a story would not go out. Both hold the tool's name and which refusal it was:
// never a value, a text, an account name or an address. The count also keeps the workspace id. A refusal only our own fault can cause is
// also told to the platform owner at once (lib/ops/fault.ts).
import { en } from "@/lib/i18n/en";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { reportedThisHour, reportFault } from "@/lib/ops/fault";
import { countRefusal } from "@/lib/ops/refusals";
import { OURS } from "@/lib/ops/signals";

const NAME = new Map(Object.entries(mcpWords("en").refuse).flatMap(([k, v]) => (typeof v === "string" ? [[v, k] as const] : [])));

/** The platform errors a tool passes on as the app says them (friendlyError in app/app/format.ts). */
const SAID: readonly (readonly [string, string])[] = [
  [en.errors.window24h, "window24h"],
  [en.errors.expired, "notConnected"],
  [en.errors.rateLimit, "rateLimit"],
  [en.errors.gone, "notFound"],
];

/**
 * Sentences that carry a number, a name or a platform, and those written outside mcp-words. The first that fits names the refusal, so the
 * order matters. tests/mcp/refusal-log.test.ts fails when a refusal in the source has no name here.
 */
const OTHERS: readonly (readonly [string, RegExp])[] = [
  ["linkNotSaved", /^Nothing was sent:/],
  ["linksOnly", /Nothing was left of the text|the owner did not write is removed|words the owner did not say/],
  ["needsYes", /Nothing was done yet/],
  ["role", /workspace role may not use/],
  ["customerStopped", /latest message is STOP|asked to stop|blocked (the bot|by the shop)/],
  ["window24h", /24.?hour.{0,30}window|within (the last )?24 hours|\(#10\)|2018278/i],
  ["notConnected", /is not connected|^No account is connected|^No .{1,40} is connected|not connected (to this workspace|for this shop)|no working .{1,30} connected|This shop has no (Facebook Page|Instagram account)|token expired|reconnect\b|connect it again/],
  ["limit", /limit is reached|free plan's|This plan allows \d|larger than the \d+ MB|file is too large\. The limit|customer files today|^Too many links|already has \d+ rules|at most \d+ reply buttons/],
  ["rateLimit", /rate limit|limiting requests|\(#4\)|\(#613\)/i],
  ["soon", /coming soon/i],
  ["notSetUp", /is not set up on this server/],
  ["unfit", /^Those arguments do not fit this tool/],
  ["stillProcessing", /^YouTube is still processing this video/],
  ["tooSlow", /took too long|did not answer in time|not enough time|timed? ?out|may still have gone through|may have gone through/i],
  ["metaFailed", /Meta refused this|did not answer, so the comment could not be read|(Facebook|Instagram|YouTube) (refused this|had a temporary problem|could not do it|did not confirm)|(Facebook|Instagram|Meta|WhatsApp|Telegram)( or Instagram)? did not (answer|return)|Could not read from Meta|request failed|^(FB|IG|WA|Facebook|Instagram)\b[^:{]{0,40}\b[45]\d\d:/],
  ["unavailable", /^(Could not (read|make|do)|The .{1,40} could not be read|The file could not be read)|could not be (read|checked|looked up) (right now|just now)/],
  ["fileGone", /was not stored|could not be fetched|did not arrive|no attached file|^"[^"]*" is not (a picture|a video|one of the files)|is not a file of this workspace|That picture was not found|files? .{0,10}(is|are) empty|same id/i],
  ["notFound", /(was|were) not found|^Could not find|no .{0,40}with (that|the) id|There is no |sent no TikTok post|No rule of this account|No connected .{1,60}matches|is not on the connected|is not a link to|is not one of the latest|no (size or colour|comment waiting)|not an? .{1,20}account connected/],
  ["already", /already (paused|on\b|deleted|hidden|done|in the same group)|is deleted|is not hidden|is not (paused|active) any more|Nothing (would|to) change|already \w+\.$/],
  ["cutText", /text that was cut short/],
  ["changed", /changed after the card|no longer|is not the one the card showed|were not looked up|could not be read\. Propose/],
  ["chooseOne", /several|More than one|^Which |two different shops|Ask the owner which one/],
  ["wrongFile", /is a (video|picture|document), (but|not)|is a \S+, not a|JPEG|WebP|PNG|must be (a|the id of a).{0,40}(picture|video|document|PDF)|needs? (a|an|exactly one)( attached)? ?(picture|video|file|media| Ask)|pictures only|takes .{0,20}pictures/i],
  ["tooLong", /too long|longer than|at most \d+ characters|at most 30 hashtags/i],
  ["upgradeNeeded", /Call get_plan so the Upgrade link/],
  ["notAvailable", /Tell the owner this, in their language/],
  ["badArguments", /^(Give|Name|Write|Pass)\b|must (be|hold|start)|not both|is required|is not a valid|not a valid (address|phone)|needs? (a|an|the|media|a file)\b|is a bare id|split_caption|cannot be part of the call|Telegram does not allow|does not fit Telegram|Use one of them|would get nothing|link,? but platform/],
  ["notPossible", /cannot|can not|^Not possible|has no |have no |is for ads only|is made vertical|has no right|no longer an admin|only a person|has no recipient|written by the shop's own|priced in|several prices|would not keep|is a 24-hour story|no story|A document is not a post|no price yet|^Nothing is asked|^The rule /],
  // What a platform answered, with only "nothing changed" of our own after it.
  ["notDone", /Nothing was (changed|saved)\.$/],
];

const UNFIT = "Input validation error";
const fieldsOf = (text: string): string[] => [...new Set([...text.matchAll(/ at ([\w.[\]]{1,60})$/gm)].map((m) => m[1]))].slice(0, 6);
const atFields = (fields: readonly string[]): string => `arguments at ${fields.join(", ") || "the top level"}`;

function nameOf(text: string): string {
  if (text.includes(UNFIT)) return atFields(fieldsOf(text));
  return NAME.get(text) ?? SAID.find(([said]) => text.includes(said))?.[1] ?? OTHERS.find(([, words]) => words.test(text))?.[0] ?? "in other words";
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
