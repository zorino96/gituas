// Words of the Telegram order notices (en, ckb, ar): the fixed message a buyer gets when an order is confirmed, sent or delivered,
// and the card where the owner switches this on. Client-safe: no server imports. The message is built here (pure) so the card can show
// the exact sample the buyer would read.
import type { Lang } from "./lang";

export type NoticeStatusKey = "CONFIRMED" | "SENT" | "DELIVERED";

export type NoticeOrderText = { ref: string; product: string; total: string };

export type NoticeWords = {
  title: string;
  hint: string;
  switchLabel: string;
  switchHint: string;
  sampleTitle: string;
  statusName: Record<NoticeStatusKey, string>;
  saved: string;
  errors: { signIn: string; notAllowed: string; shopOnly: string; noBot: string; failed: string };
  /** The buyer's message for one status. */
  message: (status: NoticeStatusKey, o: NoticeOrderText) => string;
  /** The sample order the card shows. */
  sample: NoticeOrderText;
};

// The order reference is Latin ("#A1B2C3") inside right-to-left text: a left-to-right mark keeps the "#" on the right side.
const LRM = String.fromCodePoint(0x200e);
const ltr = (s: string) => (s ? `${LRM}${s}${LRM}` : s);

const lines = (head: string, itemLabel: string, totalLabel: string, o: NoticeOrderText): string =>
  [head, o.product ? `${itemLabel}: ${o.product}` : "", o.total ? `${totalLabel}: ${o.total}` : ""].filter(Boolean).join("\n");

const en: NoticeWords = {
  title: "Order notices",
  hint: "When an order changes to confirmed, sent or delivered, the buyer gets one short message in their Telegram chat, once per status. Only buyers who wrote to the bot get it, and never one who typed stop or blocked the bot.",
  switchLabel: "Tell buyers about their order",
  switchHint: "Off by default. Nothing is sent while this is off.",
  sampleTitle: "What the buyer reads",
  statusName: { CONFIRMED: "Confirmed", SENT: "Sent", DELIVERED: "Delivered" },
  saved: "Saved.",
  errors: {
    signIn: "Sign in again.",
    notAllowed: "You do not have the right to change this.",
    shopOnly: "This is only for shops.",
    noBot: "Connect a Telegram bot first.",
    failed: "It did not save. Try again.",
  },
  message: (s, o) =>
    lines(
      s === "CONFIRMED" ? `Your order ${o.ref} is confirmed.` : s === "SENT" ? `Your order ${o.ref} is on its way.` : `Your order ${o.ref} was delivered. Thank you!`,
      "Item",
      "Total",
      o,
    ),
  sample: { ref: "#A1B2C3", product: "Sample shoes, size 42", total: "25,000 IQD" },
};

const ckb: NoticeWords = {
  title: "ئاگادارکردنەوەی داواکاری",
  hint: "کاتێک داواکارییەک دەگۆڕێت بۆ پشتڕاستکراو، نێردراو یان گەیەندراو، کڕیار یەک نامەی کورت لە چاتی تێلێگرامەکەی وەردەگرێت، تەنها جارێک بۆ هەر دۆخێک. تەنها ئەو کڕیارانە وەریدەگرن کە نامەیان بۆ بۆتەکە نووسیوە، و هەرگیز بۆ ئەوەی stop نووسیبێت یان بۆتەکەی بلۆک کردبێت.",
  switchLabel: "کڕیار لە داواکارییەکەی ئاگادار بکەرەوە",
  switchHint: "بە پێشوەختە کوژاوەیە. تا کوژاوە بێت هیچ نانێردرێت.",
  sampleTitle: "ئەوەی کڕیار دەیخوێنێتەوە",
  statusName: { CONFIRMED: "پشتڕاستکرایەوە", SENT: "نێردرا", DELIVERED: "گەیەندرا" },
  saved: "پاشەکەوت کرا.",
  errors: {
    signIn: "دووبارە بچۆ ژوورەوە.",
    notAllowed: "مافی گۆڕینی ئەمەت نییە.",
    shopOnly: "ئەمە تەنها بۆ فرۆشگاکانە.",
    noBot: "سەرەتا بۆتێکی تێلێگرام بەستەوە.",
    failed: "پاشەکەوت نەکرا. دووبارە هەوڵبدەرەوە.",
  },
  message: (s, o) => {
    const ref = ltr(o.ref);
    return lines(
      s === "CONFIRMED" ? `داواکارییەکەت ${ref} پشتڕاستکرایەوە.` : s === "SENT" ? `داواکارییەکەت ${ref} نێردرا و لە ڕێگایە.` : `داواکارییەکەت ${ref} گەیەندرا. سوپاس!`,
      "کاڵا",
      "کۆی گشتی",
      o,
    );
  },
  sample: { ref: "#A1B2C3", product: "پێڵاوی نموونە، ژمارە ٤٢", total: "25,000 IQD" },
};

const ar: NoticeWords = {
  title: "إشعارات الطلب",
  hint: "عندما تتغير حالة الطلب إلى مؤكد أو مشحون أو مُسلَّم، يصل المشتري رسالة قصيرة واحدة في محادثة تيليجرام، مرة واحدة لكل حالة. لا تصل إلا لمن كتب للبوت، ولا تصل أبداً لمن كتب stop أو حظر البوت.",
  switchLabel: "أخبر المشترين عن طلباتهم",
  switchHint: "متوقف افتراضياً. لا يُرسل شيء ما دام متوقفاً.",
  sampleTitle: "ما يقرؤه المشتري",
  statusName: { CONFIRMED: "مؤكد", SENT: "مشحون", DELIVERED: "مُسلَّم" },
  saved: "تم الحفظ.",
  errors: {
    signIn: "سجّل الدخول من جديد.",
    notAllowed: "ليست لديك صلاحية تغيير هذا.",
    shopOnly: "هذا للمتاجر فقط.",
    noBot: "اربط بوت تيليجرام أولاً.",
    failed: "لم يُحفظ. حاول مرة أخرى.",
  },
  message: (s, o) => {
    const ref = ltr(o.ref);
    return lines(
      s === "CONFIRMED" ? `تم تأكيد طلبك ${ref}.` : s === "SENT" ? `تم شحن طلبك ${ref} وهو في الطريق.` : `تم تسليم طلبك ${ref}. شكراً لك!`,
      "المنتج",
      "المجموع",
      o,
    );
  },
  sample: { ref: "#A1B2C3", product: "حذاء تجريبي، مقاس 42", total: "25,000 IQD" },
};

export function telegramNoticeWords(lang: Lang): NoticeWords {
  return lang === "ar" ? ar : lang === "en" ? en : ckb;
}
