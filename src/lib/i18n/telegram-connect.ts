// Telegram in the owner chat's Accounts card and the "connect first" step. Client-safe, no server imports.
// Style of telegram-chat.ts: `ckb` and `ar` are annotated with the type of `en`, so a missing key fails tsc.
import type { Lang } from "./lang";

export type TelegramConnectWords = {
  /** The card head and the "connect first" button. */
  title: string;
  /** The "connect first" button (plain link to the Telegram page). */
  connectFirst: string;
  notConnected: string;
  connectedAs: (username: string) => string;
  connectedNoName: string;
  channels: (n: number) => string;
  help: string;
  open: string;
  guideTitle: string;
};

const en: TelegramConnectWords = {
  title: "Telegram",
  connectFirst: "Or connect Telegram",
  notConnected: "No Telegram bot is connected yet.",
  connectedAs: (username) => `Connected as @${username}`,
  connectedNoName: "A Telegram bot is connected.",
  channels: (n) => (n === 1 ? "1 channel" : `${n} channels`),
  help: "The bot token is pasted on the Telegram page, never in this chat. The inbox, channels and posting are there too.",
  open: "Open Telegram",
  guideTitle: "How to create your bot",
};

const ckb: TelegramConnectWords = {
  title: "تێلێگرام",
  connectFirst: "یان تێلێگرام ببەستەوە",
  notConnected: "هێشتا هیچ بۆتێکی تێلێگرام نەبەستراوەتەوە.",
  connectedAs: (username) => `بەستراوەتەوە بە @${username}`,
  connectedNoName: "بۆتێکی تێلێگرام بەستراوەتەوە.",
  channels: (n) => `${n} کەناڵ`,
  help: "تۆکنی بۆتەکە لە لاپەڕەی تێلێگرام دادەنرێت، هەرگیز لەم گفتوگۆیەدا. نامەکان، کەناڵەکان و بڵاوکردنەوەش لەوێن.",
  open: "کردنەوەی تێلێگرام",
  guideTitle: "چۆن بۆتەکەت دروست دەکەیت",
};

const ar: TelegramConnectWords = {
  title: "تيليغرام",
  connectFirst: "أو اربط تيليغرام",
  notConnected: "لم يتم ربط أي بوت تيليغرام بعد.",
  connectedAs: (username) => `مربوط باسم @${username}`,
  connectedNoName: "تم ربط بوت تيليغرام.",
  channels: (n) => (n === 1 ? "قناة واحدة" : `${n} قنوات`),
  help: "يُلصق رمز البوت في صفحة تيليغرام، وليس في هذه المحادثة أبداً. صندوق الوارد والقنوات والنشر هناك أيضاً.",
  open: "فتح تيليغرام",
  guideTitle: "كيف تنشئ بوتك",
};

export function telegramConnectWords(lang: Lang): TelegramConnectWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
