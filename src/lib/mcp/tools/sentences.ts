// What an AI app reads where a shared chat tool speaks to the chat's own screen. The chat tools are written for the in-app chat: they name
// chat-only tools (show_accounts, set_shop_options, get_plan_usage) and its Connect button, which /mcp does not have. Here those sentences are
// said as what an AI app can really do, for every app: a thrown refusal (mcpSentence) and a sentence inside a result (appWords, appData).
import { Whole } from "@/lib/chat/wrap";
import { mcpWords } from "@/lib/i18n/mcp-words";

const w = mcpWords("en");

export const SEVERAL =
  "This workspace has several Facebook Pages or Instagram accounts, so Gituas will not guess which one to post as. Pass facebook_account and/or instagram_account with an id from list_accounts, then try again (to post on two Pages, call this tool once per Page).";
const SEVERAL_YOUTUBE = "This workspace has several YouTube channels, so Gituas will not guess which one to use. Pass youtube_account with an id from list_accounts, then try again.";

/** The chat's refusals talk to its own screen ("the Connect button that show_accounts puts in the chat"); here the AI app has other ways. */
export function mcpSentence(message: string): string {
  if (/show_accounts/.test(message)) {
    const not = /^(\w+) is not connected/.exec(message);
    if (not) return w.refuse.notConnected(not[1]);
    if (/several YouTube/i.test(message)) return SEVERAL_YOUTUBE;
    if (/several/i.test(message)) return SEVERAL;
    return "No account is connected yet. Use get_connect_link with no platform: it gives ONE link to a page that lists every platform.";
  }
  // The chat has no templates; here the AI app has two tools for them (a customer who wrote STOP is refused first, with another sentence).
  if (/Message templates are not part of the chat yet/.test(message)) {
    return "The 24-hour window is closed: WhatsApp allows a free message only within 24 hours of the customer's last message. To reach this customer now, use list_whatsapp_templates and send_whatsapp_template (an approved template may go out outside the window), or wait until the customer writes again.";
  }
  return message.replace(/\s*(?:attached|attachment)\b[^.]*\./gi, " ").trim() || w.refuse.internal;
}

/** [a piece of one chat tool's sentence, what an AI app is told instead]. Whole phrases only, so a customer's words are never touched. */
export const CHAT_ONLY: readonly (readonly [string, string])[] = [
  ["with the Connect button that show_accounts puts in the chat", "with a link from get_connect_link"], // chat/tools/reads.ts
  ["that the right account is connected (show_accounts)", "that the right account is connected (list_accounts)"], // chat/tools/reads.ts
  ["connected. Call show_accounts.", "connected. get_connect_link gives a link that connects it."], // chat/tools/rules-posts.ts
  ["(set_shop_options, only with the owner's yes)", "(set in the Gituas app)"], // chat/tools/rules-posts.ts
  ["A higher plan (get_plan_usage)", "A higher plan (get_plan)"], // chat/tools/rules-posts.ts
  ["automatic-reply settings (set_shop_options)", "automatic-reply settings in the Gituas app"], // chat/tools/reads-rules.ts
  ["automatic-reply settings with set_shop_options", "automatic-reply settings in the Gituas app"], // chat/tools/writes-rules.ts
];

export const appWords = (text: string): string => CHAT_ONLY.reduce((t, [from, to]) => t.split(from).join(to), text);

/** `words` on every string of a result's data, BEFORE it is wrapped (wrapping cuts a long string, and a cut sentence no longer matches). */
export function appData(data: unknown, words: (text: string) => string = appWords): unknown {
  if (typeof data === "string") return words(data);
  // A text marked to be read whole is the person's own or a customer's: it is passed on as it is.
  if (data instanceof Whole) return data;
  if (Array.isArray(data)) return data.map((v) => appData(v, words));
  if (data && typeof data === "object" && !(data instanceof Date)) return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, appData(v, words)]));
  return data;
}
