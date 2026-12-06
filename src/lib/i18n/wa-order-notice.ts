// Words for the automatic WhatsApp order notices (G-27). Kept out of wa.ckb.ts / wa.ar.ts / wa.en.ts so this feature does not touch the
// shared dictionaries. Keys are identical in all three languages.
// Sentences the screen passes through friendlyError() (src/app/app/format.ts) must not contain "rate", "limit", "outside", "window",
// "expired", "reconnect", "not connected" or a stand-alone 10.
import type { Lang } from "./lang";

export const waOrderNoticeCkb = {
  sec: "ئاگادارکردنەوەی خۆکاری داواکاری",
  hint: "کاتێک دۆخی داواکارییەک دەگۆڕدرێت، تێمپلەیتێکی پەسەندکراوی ئەم ژمارەی واتسئاپە بۆ کڕیار دەنێردرێت (تەنها جارێک بۆ هەر دۆخێک). تەنها بۆ ئەو کڕیارانە دەنێردرێت کە پێشتر نامەیان بۆ فرۆشگاکەت نووسیوە، و ئەگەر STOP یان وەستانیان نووسیبێت هەرگیز ناگات. تەنها تێمپلەیتی خزمەتگوزاری (UTILITY) بەکاردێت.",
  enabled: "ئاگادارکردنەوەی خۆکار",
  enabledHint: "کاتێک بکوژێنرێتەوە هیچ شتێک خۆکارانە ناگات.",
  status: { CONFIRMED: "پشتڕاستکرایەوە", SENT: "نێردرا", DELIVERED: "گەیەندرا" } as Record<string, string>,
  noTemplate: "- هیچ نەنێردرێت -",
  pickTemplate: "تێمپلەیت",
  fieldFor: (v: string) => (/^\d+$/.test(v) ? `زانیاری بۆ {{${v}}}` : `زانیاری بۆ ${v}`),
  field: {
    customer: "ناوی کڕیار",
    order: "ژمارەی داواکاری",
    product: "ناوی کاڵا",
    price: "نرخی کاڵا",
    total: "کۆی گشتی (لەگەڵ گەیاندن)",
    address: "ناونیشان",
    city: "شار",
  } as Record<string, string>,
  noApproved: "هیچ تێمپلەیتێکی خزمەتگوزاری پەسەندکراو نییە. لە خوارەوە دروستی بکە (جۆر: UTILITY) و چاوەڕێی پەسەندکردنی Meta بە.",
  save: "هەڵگرتن",
  saved: "ڕێکخستنەکان هەڵگیران.",
  recent: "دوایین ئاگادارکردنەوەکان",
  noRecent: "هێشتا هیچ ئاگادارکردنەوەیەک نەنێردراوە.",
  result: { SENT: "نێردرا", SENDING: "لە ناردندایە", SKIPPED: "نەنێردرا", FAILED: "شکستی هێنا" } as Record<string, string>,
  retry: "دووبارە هەوڵ بدەرەوە",
  retried: "ئاگادارکردنەوەکە نێردرا.",
  reasons: {
    not_opted_in: "کڕیار پێشتر نامەی بۆ فرۆشگاکەت نەنووسیوە",
    opted_out: "کڕیار داوای وەستانی کردووە",
    no_buyer: "ژمارەی کڕیار نییە",
    not_utility: "تێمپلەیتەکە جۆری خزمەتگوزاری نییە",
    not_found: "تێمپلەیتەکە نەدۆزرایەوە",
    not_approved: "تێمپلەیتەکە پەسەند نەکراوە",
    count: "ژمارەی زانیارییەکان لەگەڵ تێمپلەیتەکە ناگونجێت",
    unsupported: "ئەم تێمپلەیتە ناتوانرێت خۆکارانە بنێردرێت",
    failed: "واتسئاپ نەیگەیاند",
  } as Record<string, string>,
  errors: {
    notFound: "ئەم تێمپلەیتە بە ئەم زمانە لە هەژمارەکەتدا نەدۆزرایەوە.",
    notApproved: "ئەم تێمپلەیتە هێشتا پەسەند نەکراوە.",
    notUtility: "تەنها تێمپلەیتی خزمەتگوزاری (UTILITY) بۆ ئاگادارکردنەوەی داواکاری دەشێت، نەک بازاڕگەری.",
    unsupported: "ئەم تێمپلەیتە ناتوانرێت خۆکارانە بنێردرێت (وێنە، ڤیدیۆ یان دوگمەی بەهادار لە خۆدەگرێت).",
    count: (n: number) => `ئەم تێمپلەیتە ${n} زانیاری دەوێت؛ بۆ هەر گۆڕاوێک یەکێک هەڵبژێرە.`,
    listFailed: "لیستی تێمپلەیتەکان نەهات. دووبارە هەوڵ بدەرەوە.",
    noEvent: "ئەم دۆخە ئاگادارکردنەوەی نییە.",
    switchedOff: "ئاگادارکردنەوەی خۆکار کوژاوەتەوە.",
    noTemplate: "بۆ ئەم دۆخە هیچ تێمپلەیتێک هەڵنەبژێردراوە.",
    alreadySent: "ئاگادارکردنەوەی ئەم دۆخە پێشتر بۆ ئەم داواکارییە نێردراوە.",
    inProgress: "ئاگادارکردنەوەکە لە ناردندایە.",
    statusMismatch: "دۆخی داواکارییەکە گۆڕاوە.",
    orderNotFound: "داواکارییەکە نەدۆزرایەوە.",
    noBuyer: "ئەم داواکارییە ژمارەی تەلەفۆنی کڕیاری تێدا نییە.",
  },
};

export type WaOrderNoticeCopy = typeof waOrderNoticeCkb;

export const waOrderNoticeAr: WaOrderNoticeCopy = {
  sec: "إشعارات الطلبات التلقائية",
  hint: "عند تغيّر حالة الطلب يُرسل إلى المشتري قالب معتمد من رقم واتساب هذا (مرة واحدة فقط لكل حالة). يُرسل فقط لمن راسل متجرك من قبل، ولا يُرسل أبدًا لمن كتب STOP أو إيقاف. تُستخدم قوالب الخدمة (UTILITY) فقط.",
  enabled: "الإشعار التلقائي",
  enabledHint: "عند إيقافه لا يُرسل أي شيء تلقائيًا.",
  status: { CONFIRMED: "تم التأكيد", SENT: "تم الشحن", DELIVERED: "تم التسليم" },
  noTemplate: "- لا يُرسل شيء -",
  pickTemplate: "القالب",
  fieldFor: (v) => (/^\d+$/.test(v) ? `معلومة لـ {{${v}}}` : `معلومة لـ ${v}`),
  field: {
    customer: "اسم الزبون",
    order: "رقم الطلب",
    product: "اسم المنتج",
    price: "سعر المنتج",
    total: "المجموع (مع التوصيل)",
    address: "العنوان",
    city: "المدينة",
  },
  noApproved: "لا يوجد قالب خدمة معتمد. أنشئ واحدًا في الأسفل (الفئة: UTILITY) وانتظر موافقة Meta.",
  save: "حفظ",
  saved: "تم حفظ الإعدادات.",
  recent: "آخر الإشعارات",
  noRecent: "لم يُرسل أي إشعار بعد.",
  result: { SENT: "أُرسل", SENDING: "قيد الإرسال", SKIPPED: "لم يُرسل", FAILED: "فشل" },
  retry: "حاول مرة أخرى",
  retried: "تم إرسال الإشعار.",
  reasons: {
    not_opted_in: "المشتري لم يراسل متجرك من قبل",
    opted_out: "المشتري طلب التوقف",
    no_buyer: "لا يوجد رقم للمشتري",
    not_utility: "القالب ليس من فئة الخدمة",
    not_found: "لم يُعثر على القالب",
    not_approved: "القالب غير معتمد",
    count: "عدد المعلومات لا يطابق القالب",
    unsupported: "لا يمكن إرسال هذا القالب تلقائيًا",
    failed: "لم تقبله واتساب",
  },
  errors: {
    notFound: "لم يُعثر على هذا القالب بهذه اللغة في حسابك.",
    notApproved: "لم تتم الموافقة على هذا القالب بعد.",
    notUtility: "يُسمح فقط بقوالب الخدمة (UTILITY) لإشعارات الطلبات، وليس القوالب التسويقية.",
    unsupported: "لا يمكن إرسال هذا القالب تلقائيًا (يحتوي على صورة أو فيديو أو زر بقيمة).",
    count: (n) => `هذا القالب يحتاج إلى ${n} من المعلومات؛ اختر واحدة لكل متغير.`,
    listFailed: "تعذّر تحميل القوالب. حاول مرة أخرى.",
    noEvent: "لا يوجد إشعار لهذه الحالة.",
    switchedOff: "الإشعار التلقائي متوقف.",
    noTemplate: "لم يُختر قالب لهذه الحالة.",
    alreadySent: "أُرسل إشعار هذه الحالة لهذا الطلب من قبل.",
    inProgress: "الإشعار قيد الإرسال.",
    statusMismatch: "تغيّرت حالة الطلب.",
    orderNotFound: "لم يُعثر على الطلب.",
    noBuyer: "هذا الطلب لا يحتوي على رقم هاتف للمشتري.",
  },
};

export const waOrderNoticeEn: WaOrderNoticeCopy = {
  sec: "Automatic order notices",
  hint: "When an order changes status, an approved template of this WhatsApp number is sent to the buyer (once per status). It only goes to buyers who wrote to your shop first, and never to anyone whose latest message is STOP. Only utility templates (UTILITY) are used.",
  enabled: "Automatic notices",
  enabledHint: "While this is off, nothing is sent automatically.",
  status: { CONFIRMED: "Confirmed", SENT: "Shipped", DELIVERED: "Delivered" },
  noTemplate: "- Send nothing -",
  pickTemplate: "Template",
  fieldFor: (v) => (/^\d+$/.test(v) ? `Detail for {{${v}}}` : `Detail for ${v}`),
  field: {
    customer: "Customer name",
    order: "Order number",
    product: "Product name",
    price: "Product price",
    total: "Total (with delivery)",
    address: "Address",
    city: "City",
  },
  noApproved: "There is no approved utility template yet. Create one below (category UTILITY) and wait for Meta to approve it.",
  save: "Save",
  saved: "Settings saved.",
  recent: "Latest notices",
  noRecent: "No notice has been sent yet.",
  result: { SENT: "Sent", SENDING: "Sending", SKIPPED: "Not sent", FAILED: "Failed" },
  retry: "Try again",
  retried: "The notice was sent.",
  reasons: {
    not_opted_in: "The buyer never wrote to your shop",
    opted_out: "The buyer asked to stop",
    no_buyer: "No buyer number",
    not_utility: "The template is not a utility template",
    not_found: "Template not found",
    not_approved: "Template not approved",
    count: "The number of details does not match the template",
    unsupported: "This template cannot be sent automatically",
    failed: "WhatsApp did not deliver it",
  },
  errors: {
    notFound: "This template was not found in this language on your account.",
    notApproved: "This template is not approved yet.",
    notUtility: "Only utility templates (UTILITY) may be used for order notices, not marketing ones.",
    unsupported: "This template cannot be sent automatically (it has a picture, video or a button with a value).",
    count: (n) => `This template needs ${n} detail${n === 1 ? "" : "s"}; pick one for each variable.`,
    listFailed: "Could not load the templates. Try again.",
    noEvent: "This status has no notice.",
    switchedOff: "Automatic notices are switched off.",
    noTemplate: "No template is chosen for this status.",
    alreadySent: "The notice for this status was already sent for this order.",
    inProgress: "The notice is being sent.",
    statusMismatch: "The order's status has changed.",
    orderNotFound: "Order not found.",
    noBuyer: "This order has no buyer phone number.",
  },
};

export function waOrderNoticeCopy(lang: Lang): WaOrderNoticeCopy {
  return lang === "ar" ? waOrderNoticeAr : lang === "en" ? waOrderNoticeEn : waOrderNoticeCkb;
}

/** The plain sentence for one refusal of saveNoticeSettings or sendOrderNotice. Template-level reasons are delegated by the caller to waTemplateError. */
export function waOrderNoticeError(
  r: { reason: string; expected?: number; error?: string },
  copy: WaOrderNoticeCopy,
  shared: { notConnected: string; notOptedIn: string; optedOut: string; failed: (why: string) => string },
  template: (r: { reason: string; expected?: number; why?: string; error?: string }) => string,
): string {
  const e = copy.errors;
  switch (r.reason) {
    case "not_connected": return shared.notConnected;
    case "not_opted_in": return shared.notOptedIn;
    case "opted_out": return shared.optedOut;
    case "not_found": return e.notFound;
    case "not_approved": return e.notApproved;
    case "not_utility": return e.notUtility;
    case "unsupported": return e.unsupported;
    case "count": return e.count(r.expected ?? 0);
    case "list_failed": return e.listFailed;
    case "no_event": return e.noEvent;
    case "switched_off": return e.switchedOff;
    case "no_template": return e.noTemplate;
    case "already_sent": return e.alreadySent;
    case "in_progress": return e.inProgress;
    case "status_mismatch": return e.statusMismatch;
    case "order_not_found": return e.orderNotFound;
    case "no_buyer": return e.noBuyer;
    case "param":
    case "too_long": return template(r);
    default: return shared.failed(r.error ?? "");
  }
}
