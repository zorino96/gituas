// Words for the WhatsApp ice breakers and slash commands (G-28). Kept out of the shared wa.* dictionaries, like the order notices (G-27).
// One type covers all three languages, so the keys cannot drift apart.
import type { Lang } from "@/lib/i18n/lang";

export const waIceBreakerCkb = {
  sec: "پرسیارە خێراکان و فەرمانەکان",
  hint: "ئەمانە لە چاتی کڕیاردا دەردەکەون. کاتێک کڕیارێک بۆ یەکەم جار نامە دەنووسێت، پرسیارە خێراکان وەک دوگمە پیشان دەدرێن. کڕیار کاتێک / دەنووسێت، لیستی فەرمانەکانت دەبینێت. کاتێک کڕیار یەکێک هەڵدەبژێرێت، وەک نامەیەکی ئاسایی دەنێردرێتەوە.",
  promptsLabel: "پرسیارە خێراکان (تا ٤)",
  promptHint: "هەر پرسیارێک تا ٨٠ پیت، بێ ئیمۆجی.",
  commandsLabel: "فەرمانەکانی / (تا ٣٠)",
  commandHint: "ناوی فەرمان: تەنها پیتی بچووکی ئینگلیزی، ژمارە و _ ، تا ٣٢ پیت. وەسف: تا ٢٥٦ پیت.",
  commandName: "ناوی فەرمان",
  commandDesc: "وەسف",
  addPrompt: "+ پرسیارێکی نوێ",
  addCommand: "+ فەرمانێکی نوێ",
  remove: "سڕینەوە",
  save: "هەڵگرتن",
  saved: "پرسیارە خێراکان و فەرمانەکان هەڵگیران.",
  loading: "چاوەڕێ بە...",
  unavailable: "ناتوانرێت ئەم ڕێکخستنە لە واتسئاپ بخوێنرێتەوە، یان ئەم ژمارەیە پشتگیری ناکات.",
  reasons: {
    too_many_prompts: "تەنها ٤ پرسیاری خێرا دەتوانیت دابنێیت.",
    prompt_too_long: "هەر پرسیارێک دەبێت تا ٨٠ پیت بێت.",
    emoji: "ئیمۆجی لە پرسیار و وەسفەکاندا ڕێگەپێنەدراوە.",
    bad_command_name: "ناوی فەرمان تەنها پیتی بچووکی ئینگلیزی، ژمارە و _ دەبێت، تا ٣٢ پیت.",
    duplicate_command: "ناوی فەرمان دووبارە بووەتەوە.",
    command_hint_empty: "وەسفی هەر فەرمانێک پێویستە.",
    command_hint_too_long: "وەسفی فەرمان دەبێت تا ٢٥٦ پیت بێت.",
    too_many_commands: "تەنها ٣٠ فەرمان دەتوانیت دابنێیت.",
    not_connected: "ژمارەی واتسئاپ هێشتا بەستراو نییە.",
    failed: "واتسئاپ ئەم ڕێکخستنەی هەڵنەگرت.",
  },
};

export type IceBreakerCopy = typeof waIceBreakerCkb;

export const waIceBreakerAr: IceBreakerCopy = {
  sec: "أسئلة سريعة وأوامر",
  hint: "تظهر هذه في محادثة الزبون. عندما يكتب زبون لأول مرة تظهر الأسئلة السريعة كأزرار، وعند كتابة / يرى الزبون قائمة أوامرك. عندما يختار الزبون أحدها تُرسَل كرسالة نصية عادية.",
  promptsLabel: "الأسئلة السريعة (حتى 4)",
  promptHint: "حتى 80 حرفاً لكل سؤال، بدون رموز تعبيرية.",
  commandsLabel: "أوامر / (حتى 30)",
  commandHint: "اسم الأمر: أحرف إنجليزية صغيرة وأرقام و _ فقط، حتى 32 حرفاً. الوصف: حتى 256 حرفاً.",
  commandName: "اسم الأمر",
  commandDesc: "الوصف",
  addPrompt: "+ سؤال جديد",
  addCommand: "+ أمر جديد",
  remove: "حذف",
  save: "حفظ",
  saved: "تم حفظ الأسئلة السريعة والأوامر.",
  loading: "جارٍ التحميل...",
  unavailable: "تعذّرت قراءة هذا الإعداد من واتساب، أو لا يدعمه هذا الرقم.",
  reasons: {
    too_many_prompts: "يمكنك إضافة 4 أسئلة سريعة فقط.",
    prompt_too_long: "يجب ألا يتجاوز كل سؤال 80 حرفاً.",
    emoji: "الرموز التعبيرية غير مسموحة في الأسئلة والأوصاف.",
    bad_command_name: "يجب أن يكون اسم الأمر أحرفاً إنجليزية صغيرة وأرقاماً و _ فقط، حتى 32 حرفاً.",
    duplicate_command: "اسم الأمر مكرر.",
    command_hint_empty: "وصف كل أمر مطلوب.",
    command_hint_too_long: "يجب ألا يتجاوز وصف الأمر 256 حرفاً.",
    too_many_commands: "يمكنك إضافة 30 أمراً فقط.",
    not_connected: "رقم واتساب غير مرتبط بعد.",
    failed: "رفض واتساب حفظ هذا الإعداد.",
  },
};

export const waIceBreakerEn: IceBreakerCopy = {
  sec: "Quick questions and commands",
  hint: "These appear in the customer's chat. When a customer writes to you for the first time, the quick questions show as buttons. When they type /, they see your command list. A tap sends its text back to you like any other message.",
  promptsLabel: "Quick questions (up to 4)",
  promptHint: "Up to 80 characters each, no emoji.",
  commandsLabel: "/ commands (up to 30)",
  commandHint: "Command name: lower-case English letters, digits and _ only, up to 32 characters. Hint: up to 256 characters.",
  commandName: "Command name",
  commandDesc: "Hint",
  addPrompt: "+ New question",
  addCommand: "+ New command",
  remove: "Remove",
  save: "Save",
  saved: "Quick questions and commands saved.",
  loading: "Loading...",
  unavailable: "WhatsApp could not return these settings, or this number does not support them.",
  reasons: {
    too_many_prompts: "You can set up to 4 quick questions.",
    prompt_too_long: "Each quick question can be up to 80 characters.",
    emoji: "Emoji are not allowed in questions and hints.",
    bad_command_name: "A command name uses lower-case English letters, digits and _ only, up to 32 characters.",
    duplicate_command: "That command name is used twice.",
    command_hint_empty: "Every command needs a hint.",
    command_hint_too_long: "A command hint can be up to 256 characters.",
    too_many_commands: "You can set up to 30 commands.",
    not_connected: "The WhatsApp number is not linked yet.",
    failed: "WhatsApp did not save these settings.",
  },
};

export function waIceBreakerCopy(lang: Lang): IceBreakerCopy {
  return lang === "ar" ? waIceBreakerAr : lang === "en" ? waIceBreakerEn : waIceBreakerCkb;
}

/** The text for a refusal: a known reason in the chosen language, with WhatsApp's own detail when it gave one. */
export function waIceBreakerError(r: { reason: string; error?: string }, c: IceBreakerCopy): string {
  const known = (c.reasons as Record<string, string>)[r.reason];
  if (r.reason === "failed") return r.error ? `${c.reasons.failed} (${r.error})` : c.reasons.failed;
  return known ?? c.reasons.failed;
}
