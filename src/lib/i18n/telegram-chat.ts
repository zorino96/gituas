// Telegram in the owner chat: the fixed answer to a pasted bot token. Client-safe, no server imports.
// Style of telegram.ts: one object per language; `ckb` and `ar` are annotated with the type of `en`, so a missing key fails tsc.
import type { Lang } from "./lang";

export type TelegramChatWords = {
  /** Said instead of an answer when the owner's message holds something shaped like a bot token. */
  tokenSafe: string;
};

const en: TelegramChatWords = {
  tokenSafe:
    "That looks like a Telegram bot token, so I did not read it and I have not kept it. A token is a password: never paste it in this chat. Open the Telegram page in Gituas and paste it there, in the box for the token. If you pasted it anywhere public, open BotFather in Telegram, choose your bot, then API Token, then Revoke current token, and use the new one.",
};

const ckb: TelegramChatWords = {
  tokenSafe:
    "ئەمە وەک تۆکنی بۆتی تێلیگرام دەچێت، بۆیە نەمخوێندەوە و هەڵم نەگرتووە. تۆکن وەک وشەی نهێنییە: هەرگیز لەم گفتوگۆیەدا دایمەنێ. لاپەڕەی تێلیگرام لە گیتواس بکەرەوە و لەوێ لە خانەی تۆکن دایبنێ. ئەگەر لە شوێنێکی گشتیدا دات نا، BotFather لە تێلیگرام بکەرەوە، بۆتەکەت هەڵبژێرە، پاشان API Token و Revoke current token، و تۆکنە نوێیەکە بەکار بهێنە.",
};

const ar: TelegramChatWords = {
  tokenSafe:
    "يبدو هذا كرمز بوت تيليغرام، لذلك لم أقرأه ولم أحتفظ به. الرمز مثل كلمة السر: لا تلصقه في هذه المحادثة أبداً. افتح صفحة تيليغرام في Gituas والصقه هناك في خانة الرمز. وإذا لصقته في مكان عام، افتح BotFather في تيليغرام واختر بوتك ثم API Token ثم Revoke current token، واستعمل الرمز الجديد.",
};

export function telegramChatWords(lang: Lang): TelegramChatWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
