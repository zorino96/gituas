// The page where the owner keeps their own links, phone numbers and @handles (/app/links), and the line on Settings that opens it.
import type { Lang } from "./lang";

export interface OwnLinksWords {
  title: string;
  intro: string;
  alsoCounted: string;
  label: string;
  add: string;
  warn: string;
  check: string;
  list: string;
  empty: string;
  remove: string;
  saved: string;
  invalid: string;
  full: string;
  forbidden: string;
  failed: string;
}

export const OWN_LINKS_WORDS: Record<Lang, OwnLinksWords> = {
  ckb: {
    title: "لینکەکانم",
    intro: "لینک و ژمارەی تەلەفۆن و ناوی @ی خۆت لێرە پاشەکەوت بکە. ئەو ئەپی AI یەی بە گیتواسەوە بەستراوە دەتوانێت ئەمانە بنێرێت، ئەوانەی تر لە نووسینەکەی دەسڕدرێنەوە.",
    alsoCounted: "ئەوانەی لە وەڵامی خۆکار و یاساکانتدا نووسیوتن، خۆیان دەژمێردرێن.",
    label: "لینک، ژمارە یان ناوی @",
    add: "پاشەکەوتکردن",
    warn: "تەنها ناونیشانی خۆت پاشەکەوت بکە. ئەوەی لێرە بێت دەکرێت بۆ کڕیارەکانت بنێردرێت و لە پۆستەکانتدا دەربکەوێت.",
    check: "پێش پاشەکەوتکردن هەموو ناونیشانەکە بخوێنەرەوە:",
    list: "پاشەکەوتکراوەکان",
    empty: "هێشتا هیچ شتێک پاشەکەوت نەکراوە.",
    remove: "لابردن",
    saved: "پاشەکەوت کرا. ئێستا لە ئەپی AI داوا بکە دووبارە بینێرێت.",
    invalid: "لینکێکی https، ژمارەی تەلەفۆن یان ناوێکی @ بنووسە.",
    full: "لیستەکە پڕە (20). سەرەتا دانەیەک لاببە.",
    forbidden: "تەنها خاوەن یان بەڕێوەبەر دەتوانێت ئەمە بگۆڕێت.",
    failed: "پاشەکەوت نەکرا. دووبارە هەوڵ بدەرەوە.",
  },
  ar: {
    title: "روابطي",
    intro: "احفظ هنا روابطك وأرقام هاتفك وأسماء @ الخاصة بك. يستطيع تطبيق الذكاء الاصطناعي المتصل بـ Gituas إرسالها، أما غيرها فيُحذف مما يكتبه.",
    alsoCounted: "ما كتبته في ردودك التلقائية وقواعدك محسوب أصلاً.",
    label: "رابط أو رقم هاتف أو اسم @",
    add: "حفظ",
    warn: "احفظ عنوانك أنت فقط. كل ما يُحفظ هنا قد يُرسل إلى زبائنك ويظهر في منشوراتك.",
    check: "اقرأ العنوان كاملاً قبل حفظه:",
    list: "المحفوظة",
    empty: "لم يُحفظ شيء بعد.",
    remove: "حذف",
    saved: "تم الحفظ. اطلب الآن من تطبيق الذكاء الاصطناعي إرساله مرة أخرى.",
    invalid: "اكتب رابط https أو رقم هاتف أو اسم @.",
    full: "القائمة ممتلئة (20). احذف واحداً أولاً.",
    forbidden: "يستطيع المالك أو المدير فقط تغيير هذا.",
    failed: "تعذّر الحفظ. حاول مرة أخرى.",
  },
  en: {
    title: "My links",
    intro: "Save your own links, phone numbers and @names here. An AI app connected to Gituas may send these; any other one is taken out of what it writes.",
    alsoCounted: "Those you wrote in your automatic replies and rules already count.",
    label: "Link, phone number or @name",
    add: "Save",
    warn: "Save only your own address. What is saved here can be sent to your customers and appear in your posts.",
    check: "Read the whole address before you save it:",
    list: "Saved",
    empty: "Nothing saved yet.",
    remove: "Remove",
    saved: "Saved. Now ask your AI app to send it again.",
    invalid: "Write an https link, a phone number or an @name.",
    full: "The list is full (20). Remove one first.",
    forbidden: "Only the owner or an admin can change this.",
    failed: "Could not save. Try again.",
  },
};
