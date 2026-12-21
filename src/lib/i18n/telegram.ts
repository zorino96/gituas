// Picks the Telegram words for a language. Client-safe: no server imports.
import type { Lang } from "./lang";
import { telegramAr } from "./telegram.ar";
import { telegramCkb } from "./telegram.ckb";
import { telegramEn, type TelegramWords } from "./telegram.en";

export type { TelegramWords };

export function telegramWords(lang: Lang): TelegramWords {
  return lang === "ar" ? telegramAr : lang === "en" ? telegramEn : telegramCkb;
}
