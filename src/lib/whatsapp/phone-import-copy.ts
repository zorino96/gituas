// Words for what the WhatsApp Business app shared (G-30): old chats, phone contacts, replies typed on the phone.
// Kept out of the shared wa.* dictionaries, like the order notices (G-27). One type covers all three languages.
import type { Lang } from "@/lib/i18n/lang";

export const waPhoneImportCkb = {
  sec: "لە مۆبایلەکەتەوە هاتووە",
  hint: "واتسئاپ بیزنس دوایین ١٨٠ ڕۆژی چاتەکانت و ناوی پەیوەندییەکانت دەنێرێت. چاتە کۆنەکان لە بەشی چاتەکان دەردەکەون و یاریدەدەری ژیرمەند لێیان دەزانێت. ئەو وەڵامانەش کە لە مۆبایلەکەت دەینووسیت لێرە دەردەکەون.",
  counts: (chats: number, contacts: number) => `${chats} چات و ${contacts} پەیوەندی هێنرا.`,
  optNote: "ناو لە پەیوەندییەکانی مۆبایل بەتەنها ڕەزامەندی نییە: تەنها ئەو کەسانە نامەیان بۆ دەنێردرێت کە خۆیان پێشتر نامەیان بۆ دوکانەکەت نووسیوە.",
  contactsLabel: "پەیوەندییەکانی مۆبایل",
  wrote: "نامەی بۆ نووسیوی",
  notWrote: "هێشتا نەینووسیوە",
  more: (n: number) => `و ${n} کەسی تر`,
  empty: "هێشتا هیچ شتێک نەهێنراوە. ئەگەر ژمارەکەت لەسەر واتسئاپ بیزنس ماوەتەوە، لە ماوەی چەند خولەکێک دەگات.",
};

export type PhoneImportCopy = typeof waPhoneImportCkb;

export const waPhoneImportAr: PhoneImportCopy = {
  sec: "من هاتفك",
  hint: "يرسل واتساب بيزنس آخر 180 يومًا من محادثاتك وأسماء جهات الاتصال. تظهر المحادثات القديمة في قائمة المحادثات ويعرفها المساعد الذكي. والردود التي تكتبها من هاتفك تظهر هنا أيضًا.",
  counts: (chats, contacts) => `تم استيراد ${chats} محادثة و${contacts} جهة اتصال.`,
  optNote: "وجود الاسم في جهات الاتصال ليس موافقة: لا تُرسل الرسائل إلا لمن كتب لمتجرك أولًا.",
  contactsLabel: "جهات اتصال الهاتف",
  wrote: "كتب للمتجر",
  notWrote: "لم يكتب بعد",
  more: (n) => `و${n} آخرين`,
  empty: "لم يُستورد شيء بعد. إذا بقي رقمك على تطبيق واتساب بيزنس فسيصل خلال دقائق.",
};

export const waPhoneImportEn: PhoneImportCopy = {
  sec: "From your phone",
  hint: "The WhatsApp Business app shares its last 180 days of chats and your contact names. Old chats show in the chat list and the smart assistant knows them. Replies you type on your phone show here too.",
  counts: (chats, contacts) => `${chats} chats and ${contacts} contacts imported.`,
  optNote: "A name in your phone contacts is not consent: messages go only to people who have already written to your shop.",
  contactsLabel: "Phone contacts",
  wrote: "wrote to the shop",
  notWrote: "has not written yet",
  more: (n) => `and ${n} more`,
  empty: "Nothing imported yet. If your number stays on the WhatsApp Business app, it arrives within minutes.",
};

export function waPhoneImportCopy(lang: Lang): PhoneImportCopy {
  return lang === "ar" ? waPhoneImportAr : lang === "en" ? waPhoneImportEn : waPhoneImportCkb;
}
