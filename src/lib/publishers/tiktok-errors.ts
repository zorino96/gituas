// Pure map from TikTok error / fail_reason codes to the keys of
// dict.errors.tiktok. The publisher cannot know the reader's language, so it
// returns the English sentence plus a " [tiktok:<key>]" tag; friendlyError
// (src/app/app/format.ts) swaps the tag for the sentence in the user's language.
import { en } from "@/lib/i18n/en";

export const TIKTOK_CODE_KEY: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: "unaudited",
  spam_risk_too_many_posts: "spamTooMany",
  spam_risk_user_banned_from_posting: "spamBanned",
  spam_risk_text: "spamText",
  reached_active_user_cap: "userCap",
  url_ownership_unverified: "urlUnverified",
  privacy_level_option_mismatch: "privacyMismatch",
  access_token_invalid: "reconnect",
  scope_not_authorized: "reconnect",
  rate_limit_exceeded: "rateLimit",
  invalid_param: "invalidParam",
  invalid_publish_id: "invalidPublishId",
  video_pull_failed: "failPullFailed",
  file_format_check_failed: "failFormat",
  duration_check_failed: "failDuration",
  frame_rate_check_failed: "failFrameRate",
  picture_size_check_failed: "failPictureSize",
  publish_cancelled: "failCancelled",
};

const TAG = /\s*\[tiktok:([A-Za-z]+)(?::([^\]]*))?\]\s*$/;

type Words = Record<string, unknown> & {
  unknown: (code: string) => string;
  unknownNoStatus: (status: number) => string;
};

/** Sentence for a key (and its argument) in one dictionary, or null. */
export function tiktokSentence(words: Words, key: string, arg?: string): string | null {
  if (key === "unknown") return words.unknown(arg ?? "");
  if (key === "unknownNoStatus") return words.unknownNoStatus(Number(arg) || 0);
  const v = words[key];
  return typeof v === "string" ? v : null;
}

/** Tagged English sentence for a TikTok code (publisher side). */
export function tiktokTagged(code: string | undefined, status?: number): string {
  const words = en.errors.tiktok as unknown as Words;
  const key = code ? TIKTOK_CODE_KEY[code] : undefined;
  if (key) return `${tiktokSentence(words, key)} [tiktok:${key}]`;
  if (code) return `${words.unknown(code)} [tiktok:unknown:${code}]`;
  return `${words.unknownNoStatus(status ?? 0)} [tiktok:unknownNoStatus:${status ?? 0}]`;
}

/** Translate a tagged publisher error or a bare TikTok code; null if neither. */
export function tiktokTranslate(raw: string, words: Words): string | null {
  const m = TAG.exec(raw);
  if (m) return tiktokSentence(words, m[1], m[2]);
  const key = TIKTOK_CODE_KEY[raw.trim()];
  return key ? tiktokSentence(words, key) : null;
}
