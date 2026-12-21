// A Telegram bot token is a password: it is never accepted in the owner chat. A message that holds one is not sent to a model, is stored
// without it (the title and the history carry a marker), and is answered with a fixed sentence that points to the Telegram page.
// Only reached while the Telegram switch is on for the workspace (turn.ts checks that first).
import { telegramChatWords } from "@/lib/i18n/telegram-chat";
import type { Lang } from "@/lib/i18n/lang";
import { answerLanguageOf } from "./language";
import { appendMessage, messageToDto } from "./store";
import type { ChatEvent } from "./types";

// The shape of a token (the same parts as the connect action's anchored check in src/lib/telegram/account.ts), found anywhere in a message.
const TOKEN_IN_TEXT = /(?<![\w-])\d{5,16}:[A-Za-z0-9_-]{30,50}(?![\w-])/g;

/** What the stored message and the thread title show in place of a token. */
export const TOKEN_REMOVED = "[Telegram token removed]";

export const hasTelegramToken = (text: string): boolean => new RegExp(TOKEN_IN_TEXT.source).test(text);

export const redactTelegramToken = (text: string): string => text.replace(TOKEN_IN_TEXT, TOKEN_REMOVED);

/** The fixed answer, in the language the person wrote (their app language when the words do not tell). The token is cut out before the language is read. */
export function tokenAnswer(text: string, appLang: Lang): string {
  const lang = answerLanguageOf(text.replace(TOKEN_IN_TEXT, " ")) ?? appLang;
  return telegramChatWords(lang).tokenSafe;
}

/** The whole turn for such a message: the person's words are saved without the token, the fixed answer follows, no model is called. */
export async function runTokenTurn(i: { threadId: string; typed: string; text: string; appLang: Lang; emit: (e: ChatEvent) => void }): Promise<void> {
  const userRow = await appendMessage(i.threadId, { role: "user", content: i.text });
  i.emit({ t: "message", message: messageToDto(userRow, new Map())! });
  const answer = await appendMessage(i.threadId, { role: "assistant", content: tokenAnswer(i.typed, i.appLang), meta: { guard: ["telegram_token"] } });
  i.emit({ t: "message", message: messageToDto(answer, new Map())! });
}
