// Words for the "private message to a commenter" button. Kept out of ckb.ts / ar.ts / en.ts so this feature
// does not touch the shared dictionaries. Keys are identical in all three languages.
// None of these strings may contain a digit 10 or the words "window", "outside", "limit", "rate", "expired",
// "reconnect": friendlyError() in src/app/app/format.ts rewrites messages that contain them.
import type { Lang } from "./lang";

export const privateReplyCkb = {
  button: "نامەی تایبەت",
  hint: "ئەم نامەیە وەک نامەی تایبەت بۆ ئەو کەسە دەنێردرێت کە کۆمێنتەکەی نووسیوە. تەنها یەک نامە بۆ هەر کەسێک دەنێردرێت، و تەنها تا 7 ڕۆژ دوای کۆمێنتەکە.",
  igHint: "ئینستاگرام: تەنها دەق.",
  placeholder: "نامەی تایبەت بنووسە…",
  sent: "نامەی تایبەت نێردرا.",
  empty: "نامەکە بەتاڵە.",
  tooLong: (max: number) => `نامەکە لە ${max} پیت زیاترە.`,
  duplicate: "ئەم کەسە پێشتر نامەی تایبەتی وەرگرتووە. بۆ هەر کەسێک تەنها یەک نامەی تایبەت دەنێردرێت.",
  window: "ماوەی 7 ڕۆژ تێپەڕیوە. نامەی تایبەت تەنها تا 7 ڕۆژ دوای کۆمێنتەکە دەنێردرێت.",
  failed: "نامەی تایبەت نەنێردرا. دووبارە هەوڵ بدەرەوە.",
  reconnect: "نامەی تایبەت نەنێردرا: پەیوەندیی ئەم ئەکاونتە چیتر کار ناکات. لە ڕێکخستنەکان دووبارە پەیوەستی بکەوە، پاشان بینێرە.",
  unreachable: "ئەم کەسە ناتوانێت نامەی تایبەت وەربگرێت (یان کۆمێنتەکە نەماوە)، بۆیە نەنێردرا. لە ژێر کۆمێنتەکە وەڵامی بدەرەوە.",
  refused: "Meta ئەم نامە تایبەتەی ڕەتکردەوە و نەنێردرا. لە ژێر کۆمێنتەکە وەڵامی بدەرەوە.",
};

export type PrivateReplyCopy = typeof privateReplyCkb;

export const privateReplyAr: PrivateReplyCopy = {
  button: "رسالة خاصة",
  hint: "تُرسل هذه الرسالة كرسالة خاصة إلى صاحب التعليق. يُسمح بإرسال رسالة خاصة واحدة فقط لكل شخص، وخلال 7 أيام من التعليق.",
  igHint: "إنستغرام: نص فقط.",
  placeholder: "اكتب الرسالة الخاصة…",
  sent: "تم إرسال الرسالة الخاصة.",
  empty: "الرسالة فارغة.",
  tooLong: (max: number) => `الرسالة أطول من ${max} حرفًا.`,
  duplicate: "أُرسلت رسالة خاصة إلى هذا الشخص من قبل. يُسمح برسالة خاصة واحدة فقط لكل شخص.",
  window: "انتهت مدة 7 أيام. تُرسل الرسالة الخاصة خلال 7 أيام من التعليق فقط.",
  failed: "تعذّر إرسال الرسالة الخاصة. حاول مرة أخرى.",
  reconnect: "لم تُرسل الرسالة الخاصة: ربط هذا الحساب لم يعد صالحاً. اربطه من جديد في الإعدادات ثم أرسل.",
  unreachable: "لا يستطيع هذا الشخص استلام رسالة خاصة (أو أن التعليق حُذف)، فلم تُرسل. رُدّ تحت التعليق بدلاً من ذلك.",
  refused: "رفضت Meta هذه الرسالة الخاصة فلم تُرسل. رُدّ تحت التعليق بدلاً من ذلك.",
};

export const privateReplyEn: PrivateReplyCopy = {
  button: "Private message",
  hint: "Sent as a private message to the person who commented. Only one private message is allowed per person, within 7 days of the comment.",
  igHint: "Instagram: text only.",
  placeholder: "Write the private message…",
  sent: "Private message sent.",
  empty: "The message is empty.",
  tooLong: (max: number) => `The message is longer than ${max} characters.`,
  duplicate: "This person already received a private message. Only one private message is allowed per person.",
  window: "The 7-day period has passed. A private message can only be sent within 7 days of the comment.",
  failed: "The private message could not be sent. Try again.",
  reconnect: "The private message was not sent: this account's connection is no longer valid. Connect it again in Settings, then send.",
  unreachable: "This person cannot receive a private message (or the comment is gone), so it was not sent. Reply under the comment instead.",
  refused: "Meta refused this private message, so it was not sent. Reply under the comment instead.",
};

export function privateReplyCopy(lang: Lang): PrivateReplyCopy {
  return lang === "ar" ? privateReplyAr : lang === "en" ? privateReplyEn : privateReplyCkb;
}
