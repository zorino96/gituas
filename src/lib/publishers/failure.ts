// What a failed publish means, in one place: whether it passes by itself, may be out after all, or needs the owner. Everything that reads
// the error text of a publisher (the scheduled clock, the owner's message) asks here, so a new error text is classified once and on
// purpose: tests/publishers/failure.test.ts collects every error text the publishers hold and fails for one that has no rule below.
//
// The rule that matters most: "passes_by_itself" is repeated by a machine, so it is only given when NOTHING can have been published. Any doubt
// about the last call of a publish is "maybe_published", and a text nobody knows is "unknown": neither is ever repeated.
//
// Pure: no database, no network.

import { ar } from "@/lib/i18n/ar";
import { ckb, type Dict } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

export type FailureKind = "passes_by_itself" | "maybe_published" | "reconnect" | "file" | "limit" | "unknown";

/** The account's row could not be read (the database did not answer): nothing was sent. */
export const ACCOUNT_UNREAD = "The account could not be read just now; nothing was sent — retry shortly.";
/** The connection never came up, so the publish call did not leave this server. */
export const NEVER_SENT = "could not be reached; nothing was sent — retry shortly.";
/** An account the post was meant for is gone from the workspace. */
export const ACCOUNT_GONE = "This account is not connected any more — reconnect.";
/** The clock found a post cut off in the middle of publishing. */
export const CUT_OFF = ckb.actions.publish.cutOff;

/** True when a failed fetch is certain to have sent nothing: no connection was made. A timeout or a reset gives no such certainty. */
export function neverSent(err: unknown): boolean {
  const cause = (err as { cause?: { code?: unknown; syscall?: unknown } } | null)?.cause;
  // The network can also go away under an open connection, with the same codes: then the request may have arrived.
  if (cause?.syscall === "read" || cause?.syscall === "write") return false;
  const code = cause?.code;
  return typeof code === "string" && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
}

/** A Graph (or Google) error as short text with the parts that say what it is in front, so cutting the text never cuts them off. */
export function apiErrorText(body: unknown, max = 250): string {
  const error = (body as { error?: unknown } | null | undefined)?.error ?? body;
  if (!error || typeof error !== "object" || Array.isArray(error)) return String(JSON.stringify(error) ?? "no answer").slice(0, max);
  const e = error as Record<string, unknown>;
  const reason = (e.errors as { reason?: unknown }[] | undefined)?.[0]?.reason;
  return JSON.stringify({ code: e.code, error_subcode: e.error_subcode, is_transient: e.is_transient, reason, ...e }).slice(0, max);
}

const numberAt = (text: string, key: string): number | null => {
  const m = new RegExp(`"${key}":(-?\\d+)`).exec(text);
  return m ? Number(m[1]) : null;
};

/** The calls that only prepare a post. Any other call counts as the one that makes it live, so a new one is never repeated by mistake. */
const BEFORE_LIVE = /^(?:(?:carousel )?(?:container|item \d+)|post photo \d+|story (?:start|upload|photo)|reel (?:start|upload))$/;

/** Meta's answer to one call. `last` is the call that makes the post live: an unclear answer to it may hide a post that went out. */
function metaAnswer(text: string, status: number, last: boolean): FailureKind {
  const code = numberAt(text, "code");
  const sub = numberAt(text, "error_subcode");
  const is = (n: number | null, ...list: number[]) => n !== null && list.includes(n);
  if (is(code, 190, 102, 10) || (code !== null && code >= 200 && code <= 299)) return "reconnect";
  // 2207042: the day's posts are used up. 2207051 and 368: Meta blocked the action for a while. 341: the Page's feed limit.
  if (is(sub, 2207042, 2207051) || is(code, 368, 341)) return "limit";
  // The same post is already on the Page.
  if (is(code, 506)) return "maybe_published";
  // A call limit (it frees itself within the hour), or a container that is not ready: a clear refusal, so nothing went out.
  if (is(code, 4, 17, 32, 613, 9007) || (code !== null && code >= 80_000 && code <= 80_014) || is(sub, 2207027) || status === 429) return "passes_by_itself";
  if (is(sub, 2207004, 2207005, 2207009, 2207023, 2207026, 2207052) || is(code, 9004, 324, 352, 389, 36000, 36001, 36003) || (code !== null && code >= 1_363_000 && code < 1_364_000)) return "file";
  // Trouble on Meta's side (or Instagram too slow in fetching our file, or a container that has expired).
  if (!last && /a video was still processing\)$/.test(text)) return "passes_by_itself";
  if (status >= 500 || is(code, -1, 1, 2) || is(sub, 2207001, 2207003, 2207020, 2207032, 2207053) || /"is_transient":true/.test(text)) return last ? "maybe_published" : "passes_by_itself";
  // "Accepted", but without the id of a post.
  if (last && status >= 200 && status < 300) return "maybe_published";
  return "unknown";
}

/** YouTube's answer. Only the start of an upload can be answered with a 5xx here: later ones are resumed by the uploader itself. */
function youTubeAnswer(text: string, status: number): FailureKind {
  if (status === 200 || status === 201) return "maybe_published"; // the upload ended but no video came back
  if (/quota|dailyLimit|uploadLimit|limitExceeded/i.test(text) && !/rateLimit/i.test(text)) return "limit";
  if (/rateLimit/i.test(text) || status === 429 || status >= 500) return "passes_by_itself";
  if (status === 401 || /insufficientPermissions|authError|youtubeSignupRequired|forbidden/i.test(text)) return "reconnect";
  return "unknown";
}

/**
 * Telegram's answer, written by the Telegram publisher as "Telegram <code>: <description>" (code 0 = our own check or the network).
 * A doubt about delivery is "maybe_published": a duplicate post in a channel is worse than a missed one.
 */
function telegramAnswer(text: string, code: number): FailureKind {
  const d = text.replace(/^Telegram \d{1,3}: /, "");
  if (code === 429) return "passes_by_itself"; // nothing was sent; Telegram says when to ask again
  if (code === 0) {
    if (/timeout|network|aborted/i.test(d)) return "maybe_published";
    if (/too big|too long|local/i.test(d)) return "file"; // our own refusal, nothing was sent
    return "unknown";
  }
  if (code >= 500) return "maybe_published";
  if (code === 401 || code === 403) return "reconnect";
  if (code === 400) {
    // Editing or deleting a message that is not there any more: nothing to reconnect, only a person can decide.
    if (/message to (?:edit|delete) not found|message can't be (?:deleted|edited)/i.test(d)) return "unknown";
    if (/chat not found|not enough rights|have no rights to send|CHAT_WRITE_FORBIDDEN/i.test(d)) return "reconnect";
    if (/file is too big|wrong file|failed to get HTTP URL content|wrong type of the web page content|PHOTO_INVALID_DIMENSIONS|message is too long|caption is too long|MESSAGE_TOO_LONG/i.test(d)) return "file";
  }
  return "unknown";
}

/** What each sentence of dict.errors.tiktok (the tag tiktokTagged adds) means. TikTok is never repeated by the clock, so no doubt is hidden here. */
const TIKTOK: Record<string, FailureKind> = {
  unaudited: "unknown",
  spamTooMany: "limit",
  spamBanned: "unknown",
  spamText: "unknown",
  userCap: "limit",
  urlUnverified: "unknown",
  privacyMismatch: "unknown",
  reconnect: "reconnect",
  rateLimit: "passes_by_itself",
  invalidParam: "unknown",
  invalidPublishId: "unknown",
  failPullFailed: "file",
  failFormat: "file",
  failDuration: "file",
  failFrameRate: "file",
  failPictureSize: "file",
  failCancelled: "unknown",
  unknown: "unknown",
  // No readable answer at all: the post may have been started.
  unknownNoStatus: "maybe_published",
};

/** The sentences the publish core refuses a post with, before anything is sent (dict keys, the same in the three languages). */
const PUBLISH_WORDS: Partial<Record<keyof Dict["actions"]["publish"], FailureKind>> = {
  unknownTarget: "unknown",
  needMedia: "file",
  igNeedsMedia: "file",
  badFile: "file",
  jpgOnly: "file",
  igJpgOnly: "file",
  carouselTooMany: "file",
  carouselNoYoutube: "file",
  carouselFbPhotosOnly: "file",
  carouselTtPhotosOnly: "file",
  storyNeedsMedia: "file",
  storyOneMedia: "file",
  storyNoTiktok: "unknown",
  storyNoYoutube: "unknown",
  storyNoWhatsapp: "unknown",
  noTiktokSchedule: "unknown",
  // The clock's own word for a post cut off in the middle.
  cutOff: "maybe_published",
  ttNoSettings: "unknown",
  // Instagram still prepares the video: the parked container goes out by itself, or the clock asks again.
  igProcessing: "passes_by_itself",
};
const SCREEN_WORDS: Partial<Record<keyof Dict["publish"], FailureKind>> = {
  blockPickTarget: "unknown",
  blockNeedContent: "unknown",
  blockCaptionLong: "unknown",
  blockYtOptions: "unknown",
  blockPickAccount: "unknown",
  ytVideoOnly: "file",
};

let sentences: Map<string, FailureKind> | null = null;
function ownSentence(text: string): FailureKind | undefined {
  if (!sentences) {
    sentences = new Map();
    for (const t of [ckb, ar, en]) {
      for (const [k, kind] of Object.entries(PUBLISH_WORDS)) sentences.set(String(t.actions.publish[k as keyof Dict["actions"]["publish"]]), kind);
      sentences.set(t.common.error, "unknown");
      for (const [k, kind] of Object.entries(SCREEN_WORDS)) sentences.set(String(t.publish[k as keyof Dict["publish"]]), kind);
    }
  }
  // The one sentence with words of its own inside.
  if ([ckb, ar, en].some((t) => text.startsWith(t.actions.publish.ttIncomplete("|").split("|")[0]))) return "unknown";
  return sentences.get(text.trim());
}

/** The publishers' own sentences. First match wins; doubt comes before everything that might be repeated. */
const RULES: readonly [FailureKind, RegExp][] = [
  // The last call was sent and no clear answer came.
  ["maybe_published", /may still have gone through|did not answer the publish call|did not confirm the upload|: not confirmed:|container status:? PUBLISHED|^no answer from media_publish/i],
  ["maybe_published", /^کاتی تەواو بوو/],

  ["reconnect", /not connected|no longer connected|token expired|token refresh failed/i],
  ["limit", /quota reached|reached Facebook's limit/i],
  // The day's own YouTube stop (ytDayLimit in the three dictionaries).
  ["limit", /uploaded to YouTube from this workspace today|ڤیدیۆ بۆ یوتیوب بارکراوە|فيديو إلى يوتيوب من هذه المساحة/],

  // Six hours were not enough, or the platform gave up on the file.
  ["file", /still processing after 6 hours|could not process the Reel|status:? ERROR/i],
  ["passes_by_itself", /status:? EXPIRED|still processing|not ready to publish yet|ready too late/i],
  // Every sentence of this kind is written where nothing has been published yet.
  ["passes_by_itself", /nothing was sent|did not answer (?:in time )?while (?:preparing|uploading)|upload kept failing|upload session expired|did not start an upload session/i],
  ["passes_by_itself", /(?:no upload address|no photo id) came back/i],
  ["passes_by_itself", /Could not (?:fetch|read the) video \((?:5\d\d|429)\)/i],

  ["file", /Could not (?:fetch|read the) video|different length than asked|could not read the video|video file is empty|up to 4 GB/i],
  ["file", /needs? (?:a |an )?(?:public )?https|with a public https URL|needs a (?:video|photo)|takes (?:exactly|at most|photos only)|photos only|needs at least one photo|^This video is /i],
  ["file", /A Facebook Reel (?:must|needs|takes|can)/i],
  ["passes_by_itself", /^Facebook reel upload: not accepted/i],
  // TikTok's upload failed before the file was complete: its own sentence says that nothing was posted.
  ["passes_by_itself", /^TikTok upload failed/i],

  // Known, and only a person can decide what to do about them.
  ["unknown", /needs a title|turned off in TikTok|^Branded content cannot|is not a privacy level|^Add a caption|switched off at the moment|must be 10 minutes to 29 days/i],
  ["unknown", /^Instagram (?:container \S+|carousel item \d+) status:|^container status /],
  // The optional Instagram settings (instagram-options.ts).
  ["unknown", /^The cover (?:must|frame must)|^(?:A collaborator|A tagged account) is not a valid|^At most \d+ (?:collaborators|tagged accounts)|^The tag position of|^A tag on a photo needs|^Alt text is at most|^The location must be/],
  // A question about a TikTok post, not a publish.
  ["unknown", /^(?:invalid|unknown) publish id$/],
];

/** The class of an error text, or null when nobody has classified it (the lint-like test fails on that; the app treats it as "unknown"). */
export function classOf(error: string): FailureKind | null {
  const text = error.trim();
  const tiktok = /\[tiktok:([A-Za-z]+)(?::[^\]]*)?\]\s*$/.exec(text);
  if (tiktok) return TIKTOK[tiktok[1]] ?? null;
  const meta = /^(Instagram|Facebook) ((?:carousel )?(?:container|item \d+)|publish|(?:post|story|reel) [a-z_]+(?: \d{1,2}(?= ))?)(?: (\d{3}): |: (?=\{))/.exec(text);
  if (meta) return metaAnswer(text, Number(meta[3] ?? 0), !BEFORE_LIVE.test(meta[2]));
  const yt = /^YouTube upload (?:start )?(\d{3})\b/.exec(text);
  if (yt) return youTubeAnswer(text, Number(yt[1]));
  const tg = /^Telegram (\d{1,3}): /.exec(text);
  if (tg) return telegramAnswer(text, Number(tg[1]));
  return ownSentence(text) ?? RULES.find(([, known]) => known.test(text))?.[0] ?? null;
}

/** The class of a failure. What is not known is "unknown": it is told to the owner and never repeated. */
export function classifyFailure(error: string | null | undefined): FailureKind {
  return classOf(error ?? "") ?? "unknown";
}

/** A picture refused for its shape, which has a better sentence than "the file". */
export function isShapeRefusal(error: string | null | undefined): boolean {
  return /aspect ratio|"code":36003\b|2207009/i.test(error ?? "");
}
