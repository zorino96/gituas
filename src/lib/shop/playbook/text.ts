// The words the shop owner reads about the playbook, in ckb, ar and en. Pure: no database, no network, no env.
import type { Lang } from "@/lib/i18n/lang";

import type { QuestionCode, StyleCode, TipCode } from "./codes";

export type PlaybookWords = {
  title: string;
  questionsTitle: string;
  stylesTitle: string;
  peakHoursTitle: string;
  tipsTitle: string;
  updated: string;
  notEnough: string;
  smartOff: string;
  reset: string;
  resetConfirm: string;
  resetDone: string;
  questions: Record<QuestionCode, string>;
  styles: Record<StyleCode, string>;
  tips: Record<TipCode, string>;
};

export const PLAYBOOK_WORDS: Record<Lang, PlaybookWords> = {
  ckb: {
    title: "ئەوەی لە کڕیارەکانتەوە فێربووین",
    questionsTitle: "کڕیارەکان زۆرتر چی دەپرسن",
    stylesTitle: "ئەو شێوازەی وەڵامدانەوە کە سەرکەوتووە",
    peakHoursTitle: "قەرەباڵغترین کاتژمێرەکان",
    tipsTitle: "پێشنیار بۆ تۆ",
    updated: "دوایین نوێکردنەوە",
    notEnough: "هێشتا چاتی پێویست نییە بۆ ئەوەی شتێک فێرببین.",
    smartOff: "وەڵامی زیرەک کوژاوەتەوە. دایگیرسێنە بۆ ئەوەی فێربوون دەست پێ بکات.",
    reset: "سڕینەوە و دەستپێکردنەوە",
    resetConfirm: "هەموو ئەوەی فێربووین دەسڕێتەوە. دڵنیایت؟",
    resetDone: "سڕایەوە. لە نامە نوێیەکانەوە دووبارە فێردەبین.",
    questions: {
      price: "نرخ",
      delivery_fee: "کرێی گەیاندن",
      delivery_time: "کاتی گەیاندن",
      size: "قیاس",
      colour: "ڕەنگ",
      availability: "ئایا بەردەستە",
      location: "ناونیشانی دوکان",
      payment: "شێوازی پارەدان",
      quality: "کوالێتی",
      exchange: "گۆڕینەوە یان گەڕاندنەوە",
    },
    styles: {
      short_replies: "وەڵامی کورت",
      ask_city: "پرسیارکردن لە شاری کڕیار",
      ask_size_colour: "پرسیارکردن لە قیاس و ڕەنگ",
      invite_to_confirm: "بانگهێشتکردنی کڕیار بۆ دڵنیاکردنەوەی داواکاری",
      greet_first: "سەرەتا سڵاوکردن",
      answer_then_next_step: "سەرەتا وەڵامی پرسیار، پاشان هەنگاوی داهاتوو",
    },
    tips: {
      add_delivery_fee: "کرێی گەیاندن زیاد بکە",
      add_sizes: "قیاسەکان بۆ کاڵاکانت زیاد بکە",
      add_location: "ناونیشانی دوکانەکەت زیاد بکە",
      answer_waiting: "وەڵامی ئەو کڕیارانە بدەرەوە کە چاوەڕێن",
      add_payment_info: "زانیاری پارەدان زیاد بکە",
      add_photos: "وێنە بۆ کاڵاکانت زیاد بکە",
      mark_sold_out: "ئەو کاڵایانەی نەماون وەک نەماو نیشانە بکە",
      reply_faster: "خێراتر وەڵام بدەرەوە",
    },
  },
  ar: {
    title: "ما تعلمناه من زبائنك",
    questionsTitle: "أكثر ما يسأل عنه الزبائن",
    stylesTitle: "أسلوب الرد الذي ينجح",
    peakHoursTitle: "أكثر الساعات ازدحاماً",
    tipsTitle: "نصائح لك",
    updated: "آخر تحديث",
    notEnough: "لا توجد محادثات كافية بعد لنتعلم منها.",
    smartOff: "الردود الذكية متوقفة. شغّلها ليبدأ التعلم.",
    reset: "مسح والبدء من جديد",
    resetConfirm: "سيُمسح كل ما تعلمناه. هل أنت متأكد؟",
    resetDone: "تم المسح. سنتعلم من جديد من الرسائل القادمة.",
    questions: {
      price: "السعر",
      delivery_fee: "أجور التوصيل",
      delivery_time: "موعد التوصيل",
      size: "المقاس",
      colour: "اللون",
      availability: "هل المنتج متوفر",
      location: "موقع المحل",
      payment: "طريقة الدفع",
      quality: "الجودة",
      exchange: "الاستبدال أو الإرجاع",
    },
    styles: {
      short_replies: "ردود قصيرة",
      ask_city: "السؤال عن مدينة الزبون",
      ask_size_colour: "السؤال عن المقاس واللون",
      invite_to_confirm: "دعوة الزبون إلى تأكيد الطلب",
      greet_first: "البدء بالتحية",
      answer_then_next_step: "الإجابة عن السؤال ثم اقتراح الخطوة التالية",
    },
    tips: {
      add_delivery_fee: "أضف أجور التوصيل",
      add_sizes: "أضف المقاسات إلى منتجاتك",
      add_location: "أضف موقع محلك",
      answer_waiting: "رد على الزبائن المنتظرين",
      add_payment_info: "أضف معلومات الدفع",
      add_photos: "أضف صوراً لمنتجاتك",
      mark_sold_out: "علّم المنتجات النافدة بأنها غير متوفرة",
      reply_faster: "رد بشكل أسرع",
    },
  },
  en: {
    title: "What we learned from your buyers",
    questionsTitle: "What buyers ask most",
    stylesTitle: "Reply habits that work",
    peakHoursTitle: "Busiest hours",
    tipsTitle: "Tips for you",
    updated: "Last updated",
    notEnough: "Not enough chats yet to learn from.",
    smartOff: "Smart replies are off. Turn them on to start learning.",
    reset: "Reset",
    resetConfirm: "Everything learned so far will be erased. Are you sure?",
    resetDone: "Reset. We will learn again from new messages.",
    questions: {
      price: "Price",
      delivery_fee: "Delivery fee",
      delivery_time: "Delivery time",
      size: "Size",
      colour: "Colour",
      availability: "Whether it is in stock",
      location: "Shop location",
      payment: "How to pay",
      quality: "Quality",
      exchange: "Exchange or return",
    },
    styles: {
      short_replies: "Short replies",
      ask_city: "Asking for the buyer's city",
      ask_size_colour: "Asking for size and colour",
      invite_to_confirm: "Inviting the buyer to confirm the order",
      greet_first: "Greeting first",
      answer_then_next_step: "Answering first, then suggesting the next step",
    },
    tips: {
      add_delivery_fee: "Add your delivery fee",
      add_sizes: "Add sizes to your products",
      add_location: "Add your shop location",
      answer_waiting: "Answer the buyers who are waiting",
      add_payment_info: "Add your payment details",
      add_photos: "Add photos to your products",
      mark_sold_out: "Mark sold-out products as out of stock",
      reply_faster: "Reply faster",
    },
  },
};
