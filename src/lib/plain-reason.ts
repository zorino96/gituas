// What a platform answered, as the person and their AI app read it: one plain sentence with the next step. Never the platform's JSON,
// a token or an address. A sentence Gituas wrote itself passes unchanged. The raw text stays in the log of the publisher.
//
// The words are chosen for friendlyError (src/app/app/format.ts) too: a screen turns "reconnect", "limiting", "24-hour" and "does not
// exist" into its own sentence in the person's language, so those words appear only where that sentence is the true one.

const RAW = /\{|https?:\/\/|access_token/i;

const field = (text: string, key: string): string | undefined => new RegExp(`"${key}":\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(text)?.[1];
const numberAt = (text: string, key: string): number | null => {
  const m = new RegExp(`"${key}":\\s*(-?\\d+)`).exec(text);
  return m ? Number(m[1]) : null;
};

const NAMES: readonly (readonly [RegExp, string])[] = [
  [/^(?:FB|Facebook)\b/, "Facebook"],
  [/^(?:IG|Instagram)\b/, "Instagram"],
  [/^(?:WA|WhatsApp)\b/, "WhatsApp"],
  [/^YouTube\b/, "YouTube"],
];

/** The platform's own words, without addresses, tokens or codes, short enough to stand inside a sentence. */
function words(text: string): string {
  const said = (field(text, "error_user_msg") || field(text, "message") || "")
    .replace(/\\[nrt]/g, " ")
    .replace(/\\(.)/g, "$1")
    .replace(/https?:\/\/\S+|access_token\S*|<[^>]*>/gi, "")
    .replace(/\(#\d+\)\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.\s:]+$/, "");
  return said.length > 110 ? `${said.slice(0, 109)}…` : said;
}

export function plainReason(raw: string | null | undefined, platform = "The platform"): string {
  const text = (raw ?? "").replace(/\s*\[tiktok:[^\]]*\]\s*$/, "").trim();
  if (!text || !RAW.test(text)) return text;
  const name = NAMES.find(([re]) => re.test(text))?.[1] ?? platform;
  const code = numberAt(text, "code");
  const sub = numberAt(text, "error_subcode");
  const status = Number(/\b([1-5]\d\d): /.exec(text)?.[1] ?? 0);
  const is = (n: number | null, ...list: number[]) => n !== null && list.includes(n);
  const among = (from: number, to: number) => code !== null && code >= from && code <= to;

  if (/not confirmed|may still have gone through/i.test(text)) return `${name} did not confirm it: check whether it is already there before doing it again.`;
  if (is(sub, 2018278, 2534022) || /outside (?:of )?(?:the )?allowed window/i.test(text)) return `The 24-hour window has closed: ${name} allows a message only within 24 hours of the person's last one.`;
  if (is(code, 551)) return `${name} says this person cannot be reached: they stopped messages or closed the chat, so nothing can be sent to them.`;
  if (is(code, 190, 102)) return `${name} says the connection is no longer valid: reconnect ${name} in Gituas, then try again.`;
  if (is(sub, 2207042, 2207051)) return `${name} says what one day allows for this account is used up: try again tomorrow.`;
  if (is(code, 4, 17, 32, 613) || among(80_000, 80_014) || status === 429 || /quotaExceeded|rateLimitExceeded/i.test(text)) return `${name} is limiting requests for now: wait a while, then try again.`;
  if (is(code, 368)) return `${name} has blocked this action for a while: wait some hours before trying again.`;
  if (is(code, 10, 3) || among(200, 299)) return `${name} did not give Gituas permission for this: reconnect ${name} in Gituas and allow every permission, then try again.`;
  if (is(code, 506)) return `${name} says this exact post is already there: check before posting again.`;
  if (is(code, 9004, 324, 352, 389, 36000, 36001, 36003) || among(1_363_000, 1_363_999) || is(sub, 2207004, 2207005, 2207009, 2207023, 2207026, 2207052) || /aspect ratio/i.test(text))
    return `${name} did not accept the file (its format, size or shape): use another JPEG picture or MP4 video, then try again.`;
  if (is(sub, 33) || /cannot be found|does not exist|cannot be loaded/i.test(text)) return `${name} says it does not exist or cannot be found (it may have been deleted): read the list again and use a current one.`;
  if (status >= 500 || is(code, -1, 1, 2) || /"is_transient":\s*true/.test(text)) return `${name} had a temporary problem: check whether it already went through, and try again in a few minutes only if it did not.`;
  const said = words(text);
  if (code === null && !said) return `${name} could not do it: check whether it already went through, then try again in a few minutes.`;
  return `${name} refused this${said ? `: ${said}` : ""}. Change what it names, then try again.`;
}
