import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import * as failure from "@/lib/publishers/failure";
import { apiErrorText, classifyFailure, classOf, neverSent, type FailureKind } from "@/lib/publishers/failure";
import { TIKTOK_CODE_KEY, tiktokTagged } from "@/lib/publishers/tiktok-errors";

describe("what a failed publish means", () => {
  const known: [FailureKind, string][] = [
    // Nothing is live before the last call, so trouble on the platform's side passes by itself there...
    ["passes_by_itself", 'Instagram container 500: {"code":2,"message":"An unexpected error has occurred."}'],
    ["passes_by_itself", 'Facebook post photo 2 503: {"code":1}'],
    ["passes_by_itself", "Facebook reel upload 502: {}"],
    ["passes_by_itself", 'YouTube upload start 503: {"code":503}'],
    ["passes_by_itself", "Facebook did not answer in time while preparing the Reel — retry shortly."],
    ["passes_by_itself", 'Instagram carousel container 400: {"code":100} (a video was still processing)'],
    // ... and the same trouble on the last call may hide a post that went out.
    ["maybe_published", 'Instagram publish 500: {"code":2,"message":"An unexpected error has occurred."}'],
    ["maybe_published", 'Instagram publish: {"code":-1,"error_subcode":2207001}'],
    ["maybe_published", 'Facebook publish 500: {"code":1}'],
    ["maybe_published", "Facebook post feed 502: {}"],
    ["maybe_published", "Facebook story photo_stories 500: {}"],
    ["maybe_published", "Facebook reel finish 500: {}"],
    ["maybe_published", "Facebook publish 200: {}"],
    ["maybe_published", "YouTube upload 200: {}"],
    ["maybe_published", 'Facebook publish 400: {"code":506,"message":"Duplicate status message"}'],
    ["maybe_published", "Facebook story some_new_step 500: {}"],
    // A clear "not now" to any call: nothing went out.
    ["passes_by_itself", 'Facebook publish 400: {"code":32,"message":"Page request limit reached"}'],
    ["passes_by_itself", 'Instagram publish 400: {"code":9007,"error_subcode":2207027}'],
    ["passes_by_itself", 'YouTube upload start 403: {"code":403,"reason":"rateLimitExceeded"}'],
    ["limit", 'YouTube upload start 403: {"code":403,"reason":"quotaExceeded"}'],
    ["limit", 'YouTube upload start 400: {"code":400,"reason":"uploadLimitExceeded"}'],
    ["limit", 'Instagram publish 403: {"code":4,"error_subcode":2207051}'],
    ["limit", 'Facebook publish 400: {"code":368}'],
    ["reconnect", 'Facebook publish 400: {"code":190}'],
    ["reconnect", 'Facebook publish 403: {"code":200,"message":"(#200) ..."}'],
    ["reconnect", 'YouTube upload start 401: {"code":401}'],
    ["reconnect", "Instagram account no longer connected"],
    ["file", 'Instagram container 400: {"code":36003,"error_subcode":2207009}'],
    ["file", "container status ERROR"],
    ["file", "still processing after 6 hours"],
    ["file", "Could not fetch video (404)."],
    ["passes_by_itself", "Could not fetch video (503)."],
    ["maybe_published", failure.CUT_OFF],
    ["unknown", 'Facebook publish 400: {"code":100}'],
    ["unknown", "words nobody has ever seen"],
    // Telegram (src/lib/publishers/failure.ts telegramAnswer): "Telegram <code>: <description>".
    ["passes_by_itself", "Telegram 429: Too Many Requests: retry after 12"],
    ["reconnect", "Telegram 400: Bad Request: chat not found"],
    ["reconnect", "Telegram 400: Bad Request: not enough rights to send text messages to the chat"],
    ["reconnect", "Telegram 400: Bad Request: have no rights to send a message"],
    ["reconnect", "Telegram 400: Bad Request: CHAT_WRITE_FORBIDDEN"],
    ["unknown", "Telegram 400: Bad Request: message to edit not found"],
    ["unknown", "Telegram 400: Bad Request: message to delete not found"],
    ["unknown", "Telegram 400: Bad Request: message can't be deleted"],
    ["reconnect", "Telegram 403: Forbidden: bot was kicked from the channel chat"],
    ["reconnect", "Telegram 403: Forbidden: bot is not a member of the channel chat"],
    ["reconnect", "Telegram 401: Unauthorized"],
    ["file", "Telegram 400: Bad Request: file is too big"],
    ["file", "Telegram 400: Bad Request: wrong file identifier/HTTP URL specified"],
    ["file", "Telegram 400: Bad Request: failed to get HTTP URL content"],
    ["file", "Telegram 400: Bad Request: wrong type of the web page content"],
    ["file", "Telegram 400: Bad Request: PHOTO_INVALID_DIMENSIONS"],
    ["file", "Telegram 400: Bad Request: message is too long"],
    ["file", "Telegram 400: Bad Request: message caption is too long"],
    ["file", "Telegram 400: Bad Request: MESSAGE_TOO_LONG"],
    ["maybe_published", "Telegram 0: timeout"],
    ["maybe_published", "Telegram 0: network error"],
    ["maybe_published", "Telegram 0: request aborted"],
    ["maybe_published", "Telegram 502: Bad Gateway"],
    ["maybe_published", "Telegram 500: Internal Server Error"],
    ["file", "Telegram 0: file too big for the Telegram upload (local check)"],
    ["file", "Telegram 0: caption too long"],
    ["unknown", "Telegram 400: Bad Request: something nobody has seen"],
    ["unknown", "Telegram 0: something nobody has seen"],
  ];
  it.each(known)("%s: %s", (kind, text) => expect(classifyFailure(text)).toBe(kind));

  it("has no class for a text nobody classified, and never repeats it", () => {
    expect(classOf("words nobody has ever seen")).toBeNull();
    expect(classifyFailure(undefined)).toBe("unknown");
  });

  it("knows the core's own sentences in the three languages", () => {
    for (const t of [ckb, ar, en]) {
      expect(classOf(t.actions.publish.badFile)).toBe("file");
      expect(classOf(t.publish.blockCaptionLong)).toBe("unknown");
      expect(classOf(t.actions.publish.ttIncomplete("privacy"))).toBe("unknown");
    }
  });

  it("every TikTok code has a class, and no readable answer is never repeated", () => {
    for (const code of Object.keys(TIKTOK_CODE_KEY)) expect(classOf(tiktokTagged(code)), code).not.toBeNull();
    expect(classOf(tiktokTagged("something_new"))).toBe("unknown");
    expect(classOf(tiktokTagged(undefined, 0))).toBe("maybe_published");
  });

  it("only a connection that never came up is certain to have sent nothing", () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    expect(neverSent(refused)).toBe(true);
    expect(neverSent(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }))).toBe(false);
    expect(neverSent(new DOMException("timeout", "TimeoutError"))).toBe(false);
    // The network went away under an open connection: the request may have arrived.
    expect(neverSent(Object.assign(new TypeError("fetch failed"), { cause: { code: "EHOSTUNREACH", syscall: "read" } }))).toBe(false);
    expect(neverSent(null)).toBe(false);
  });

  it("keeps the code of a long error when the text is cut", () => {
    const text = apiErrorText({ error: { message: "m".repeat(600), type: "OAuthException", code: 190, error_subcode: 463 } });
    expect(text).toHaveLength(250);
    expect(classifyFailure(`Facebook publish 400: ${text}`)).toBe("reconnect");
    expect(apiErrorText(null)).toBe("null");
    expect(apiErrorText(undefined)).toBe("no answer");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Every error text in the source has a class that somebody chose. A new text without one fails here: add it to failure.ts.

const FILES = [
  "publishers/facebook.ts",
  "publishers/instagram.ts",
  "publishers/instagram-finish.ts",
  "publishers/instagram-options.ts",
  "publishers/reel-rules.ts",
  "publishers/youtube.ts",
  "publishers/youtube-resumable.ts",
  "publishers/tiktok.ts",
  "publishers/tiktok-upload.ts",
  "publishers/telegram.ts",
  "merchant/publish-core.ts",
];

/** Text that only hands on an error made somewhere in the files above (or, for a rejected job, words nobody can know: "unknown"). */
const HANDED_ON = ["target.error", "err.message", "e.message", "opened.error", "up.error", "plan.error", "choice.error", "info.error", "r.error", "p.error", "s.reason.message", "lastError", 'extra.problems.join(" ")', "reelRefusal(fit.reason)", "r.error.slice(0, 500)", "carouselIssue", "problem", "explainInitError(r?.status ?? 0, j?.error)"];

/** What stands in for a value inside a text. A new one has to be named here, so that its text is really looked at. */
const SAMPLES: Record<string, string[]> = {
  what: ["post", "story", "reel"],
  label: ["start", "upload", "finish", "feed", "photo_stories"],
  doing: ["preparing the story", "uploading the photos", "preparing the Reel"],
  status: ["400", "500", "ERROR", "EXPIRED", "PUBLISHED"],
  s: ["ERROR"],
  containerId: ["17890001"],
  "childIds[0]": ["17890001"],
  "bad + 1": ["2"],
  words: ["ERROR", "EXPIRED", "PUBLISHED", "ERROR: Error: Media upload has failed with error code 2207026"],
  username: ["shop"],
  why: ["the connection dropped"],
  "options.privacyLevel": ["PUBLIC_TO_EVERYONE"],
  'isVideo ? "finish" : "photo_stories"': ["finish"],
  'status.detail ?? "error"': ["error"],
  "opened.error": ["Could not fetch video (404)."],
  NEVER_SENT: [failure.NEVER_SENT],
};
const sampleOf = (expr: string): string[] => {
  if (SAMPLES[expr]) return SAMPLES[expr];
  if (/\.status$|^status$/.test(expr)) return ["400", "500"];
  if (/^apiErrorText\(|^JSON\.stringify\(/.test(expr)) return ['{"code":100}'];
  if (/^[A-Z][A-Z_]+$|^n$|^n \+ 1$|^usage$|^total$|^Math\.round|max_video_post_duration_sec$/.test(expr)) return ["7"];
  throw new Error(`no sample for the value "${expr}" in an error text: add it to SAMPLES`);
};

function textsOf(node: ts.Expression, source: ts.SourceFile, constants: Map<string, ts.Expression>): string[] {
  const go = (n: ts.Expression) => textsOf(n, source, constants);
  const raw = node.getText(source);
  if (HANDED_ON.includes(raw)) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return node.templateSpans.reduce<string[]>((all, span) => all.flatMap((a) => sampleOf(span.expression.getText(source)).map((x) => a + x + span.literal.text)), [node.head.text]);
  if (ts.isConditionalExpression(node)) return [...go(node.whenTrue), ...go(node.whenFalse)];
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return go(node.expression);
  if (ts.isBinaryExpression(node)) return [...go(node.left), ...go(node.right)];
  if (ts.isIdentifier(node)) {
    const own = constants.get(node.text);
    if (own) return go(own);
    const shared = (failure as Record<string, unknown>)[node.text];
    if (typeof shared === "string") return [shared];
  }
  // The words of the dictionaries: m.x, t.publish.x, t.common.x, and the one that is a function.
  const word = /^(m|t\.publish|t\.common)\.(\w+)(\(.*\))?$/.exec(raw);
  if (word) {
    const section = (word[1] === "m" ? en.actions.publish : word[1] === "t.publish" ? en.publish : en.common) as unknown as Record<string, unknown>;
    const v = section[word[2]];
    return [typeof v === "function" ? String(v("x")) : String(v)];
  }
  if (/^tiktokTagged\(/.test(raw)) return [tiktokTagged("invalid_param"), tiktokTagged(undefined, 0)];
  if (/^errText\(/.test(raw)) return ['YouTube upload 400: {"code":400}', 'YouTube upload 200: {"code":100}', 'YouTube upload start 503: {"code":503}'];
  throw new Error(`an error text that cannot be read: ${raw} (write it as a plain text, or add it to HANDED_ON)`);
}

function errorTexts(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(`src/lib/${file}`, "utf8"), ts.ScriptTarget.Latest, true);
  const constants = new Map<string, ts.Expression>();
  const found: string[] = [];
  const take = (n: ts.Expression | undefined) => {
    if (n) found.push(...textsOf(n, source, constants));
  };
  const visit = (n: ts.Node, pass: 1 | 2): void => {
    if (pass === 1 && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteralLike(n.initializer)) constants.set(n.name.text, n.initializer);
    if (pass === 2) {
      if (ts.isPropertyAssignment(n) && ["error", "lastError"].includes(n.name.getText(source)) && ts.isObjectLiteralExpression(n.parent)) take(n.initializer);
      if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(source))) take(n.arguments?.[0]);
      if (ts.isCallExpression(n) && n.expression.getText(source) === "problems.push") take(n.arguments[0]);
      if (ts.isCallExpression(n) && n.expression.getText(source) === "fail") take(n.arguments[1]);
      if (ts.isReturnStatement(n) && n.expression && file.endsWith("reel-rules.ts") && ts.isStringLiteralLike(n.expression)) take(n.expression);
      if (ts.isReturnStatement(n) && n.expression && file.endsWith("reel-rules.ts") && ts.isTemplateExpression(n.expression)) take(n.expression);
    }
    ts.forEachChild(n, (c) => visit(c, pass));
  };
  visit(source, 1);
  visit(source, 2);
  return [...new Set(found)];
}

/** Errors that never leave the function that made them. */
const INTERNAL = ["network", "Google did not answer the token refresh"];

describe("every error text of the publishers", () => {
  it.each(FILES)("%s", (file) => {
    const texts = errorTexts(file).filter((t) => !INTERNAL.includes(t));
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((t) => classOf(t) === null)).toEqual([]);
  });
});
