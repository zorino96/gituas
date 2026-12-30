// Why one platform did not take a post, in plain words with what to do, in the reader's language. The screen, the pushes and any tool that
// reports a failed post ask here, so a raw platform answer is never the message and "failed" is never the whole message.
// Pure: no database, no network.

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import type { Lang } from "@/lib/i18n/lang";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import type { Target } from "@/lib/merchant/caption";
import { classifyFailure, isShapeRefusal } from "@/lib/publishers/failure";
import { tiktokTranslate } from "@/lib/publishers/tiktok-errors";

const DICTS = { ckb, ar, en };

/** A sentence the publish core wrote itself, in one of the three languages: it already says what to do. */
function ownSentence(text: string): boolean {
  // The day's number is written in Arabic-Indic digits in Sorani and Arabic.
  const bare = (s: string) => s.replace(/[\d٠-٩]+/g, "");
  return Object.values(DICTS).some(
    (t) =>
      [...Object.values(t.actions.publish), ...Object.values(t.publish)].includes(text as never) ||
      bare(t.actions.publish.ytDayLimit(1)) === bare(text) ||
      text.startsWith(t.actions.publish.ttIncomplete("|").split("|")[0]),
  );
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** The platform's own words inside its answer (which may be cut off in the middle), or "". */
function platformSaid(raw: string): string {
  const m = /"error_user_msg":"((?:[^"\\]|\\.)+)/.exec(raw) ?? /"message":"((?:[^"\\]|\\.)+)/.exec(raw) ?? /^Telegram \d{1,3}: ([\s\S]+)$/.exec(raw);
  return m ? cut(m[1].replace(/\\n/g, " ").replace(/\\(["\\/])/g, "$1"), 160) : "";
}

/** A raw answer (codes, braces, status words): never shown as it is. Anything else is a sentence one of our publishers wrote about this file or post. */
const TECHNICAL = /[{}]|\bstatus\b|container|upload (?:start )?\d{3}|^Telegram \d|still processing after|no answer from|media_publish/i;

/** An error thrown on the way (network, a broken answer), which may carry an address or a token: whether the post is out is not known. */
const THROWN = /https?:\/\/|access_token|fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|Unexpected (?:token|end)|invocation/i;

export function failureReason(target: Target | undefined, error: string | null | undefined, lang: Lang): string {
  const t = DICTS[lang];
  const w = POSTS_WORDS[lang];
  const p = (target && t.platform[target]) || w.platform;
  const raw = (error ?? "").trim();
  if (!raw) return w.silent(p);
  const tiktok = tiktokTranslate(raw, t.errors.tiktok as never);
  if (tiktok) return tiktok;
  if (ownSentence(raw)) return raw;
  if (/^Telegram 0: could not read/.test(raw)) return w.busy(p);
  if (isShapeRefusal(raw)) return w.shape(p);
  const kind = classifyFailure(raw);
  // Telegram has no permissions screen: the bot must be an admin of the channel, or be connected again.
  if (kind === "reconnect") return /^Telegram /.test(raw) ? w.tgBot : w.reconnect(p);
  if (kind === "limit") return w.limit(p);
  if (kind === "passes_by_itself") return w.busy(p);
  if (kind === "maybe_published") return w.maybe(p);
  if (!TECHNICAL.test(raw)) return THROWN.test(raw) ? w.maybe(p) : cut(raw, 200);
  const found = platformSaid(raw);
  const said = /access_token/i.test(found) ? "" : found;
  if (kind === "file") return said ? `${w.file(p)} (${said})` : w.file(p);
  return said ? w.refused(p, said) : w.silent(p);
}
