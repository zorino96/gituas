// Words for sending a message template with values (G-25). Kept out of wa.ckb.ts / wa.ar.ts / wa.en.ts so this feature does not touch
// the shared dictionaries. Keys are identical in all three languages.
// Sentences the screen passes through friendlyError() (src/app/app/format.ts) must not contain "rate", "limit", "outside", "window",
// "expired", "reconnect", "not connected" or a stand-alone 10. Opt-in, STOP and not-connected sentences come from t.wa.errors.
import type { Lang } from "./lang";

export const waTemplateCkb = {
  valuesSec: "بەهاکانی تێمپلەیتەکە",
  valueFor: (v: string) => (/^\d+$/.test(v) ? `بەها بۆ {{${v}}}` : `بەها بۆ ${v}`),
  preview: "ئەوەی کڕیار دەیبینێت",
  notSendable: {
    header_media: "ئەم تێمپلەیتە وێنە، ڤیدیۆ یان فایلی لە سەرەوە هەیە، هێشتا لێرەوە ناتوانرێت بنێردرێت.",
    header_variable: "ئەم تێمپلەیتە گۆڕاو لە ناونیشانی سەرەوەی هەیە، هێشتا لێرەوە ناتوانرێت بنێردرێت.",
    button_value: "ئەم تێمپلەیتە دوگمەی بەهادار (لینکی گۆڕاو یان کۆدی کۆپی) هەیە، هێشتا لێرەوە ناتوانرێت بنێردرێت.",
    component: "ئەم جۆرە تێمپلەیتە هێشتا لێرەوە ناتوانرێت بنێردرێت.",
    variables: "ژمارەی گۆڕاوەکانی ئەم تێمپلەیتە ڕێک نییە، ناتوانرێت بنێردرێت.",
  } as Record<string, string>,
  errors: {
    count: (n: number) => `ئەم تێمپلەیتە ${n} بەهای دەوێت.`,
    param: "هەموو بەهاکان پێویستە بنووسرێن (بەتاڵ نەبن، تا 512 پیت).",
    tooLong: "دەقی تێمپلەیتەکە دوای پڕکردنەوە لە 1024 پیت درێژترە.",
    notFound: "ئەم تێمپلەیتە بە ئەم زمانە لە هەژمارەکەتدا نەدۆزرایەوە.",
    notApproved: "ئەم تێمپلەیتە هێشتا پەسەند نەکراوە.",
    listFailed: "لیستی تێمپلەیتەکان نەهات. دووبارە هەوڵ بدەرەوە.",
    unsupported: "ئەم تێمپلەیتە هێشتا لێرەوە ناتوانرێت بنێردرێت.",
  },
  sent: "تێمپلەیتەکە نێردرا.",
  noTemplates: "هیچ تێمپلەیتێک نییە.",
  listLine: (name: string, lang: string, status: string, vars: number) => `${name} (${lang}) - ${status}${vars ? ` - ${vars} بەها` : ""}`,
  confirmCard: "تێمپلەیت",
  valuesLabel: "بەهاکان",
};

export type WaTemplateCopy = typeof waTemplateCkb;

export const waTemplateAr: WaTemplateCopy = {
  valuesSec: "قيم القالب",
  valueFor: (v) => (/^\d+$/.test(v) ? `قيمة {{${v}}}` : `قيمة ${v}`),
  preview: "ما سيراه المشتري",
  notSendable: {
    header_media: "هذا القالب يحتوي على صورة أو فيديو أو ملف في الأعلى، ولا يمكن إرساله من هنا بعد.",
    header_variable: "هذا القالب فيه متغير في العنوان العلوي، ولا يمكن إرساله من هنا بعد.",
    button_value: "هذا القالب فيه زر بقيمة (رابط متغير أو رمز نسخ)، ولا يمكن إرساله من هنا بعد.",
    component: "هذا النوع من القوالب لا يمكن إرساله من هنا بعد.",
    variables: "ترقيم متغيرات هذا القالب غير متسلسل، لذا لا يمكن إرساله.",
  },
  errors: {
    count: (n) => `هذا القالب يحتاج إلى ${n} من القيم.`,
    param: "يجب كتابة كل القيم (غير فارغة، حتى 512 حرفًا).",
    tooLong: "نص القالب بعد التعبئة أطول من 1024 حرفًا.",
    notFound: "لم يُعثر على هذا القالب بهذه اللغة في حسابك.",
    notApproved: "لم تتم الموافقة على هذا القالب بعد.",
    listFailed: "تعذّر تحميل القوالب. حاول مرة أخرى.",
    unsupported: "لا يمكن إرسال هذا القالب من هنا بعد.",
  },
  sent: "تم إرسال القالب.",
  noTemplates: "لا توجد قوالب.",
  listLine: (name, lang, status, vars) => `${name} (${lang}) - ${status}${vars ? ` - ${vars} قيم` : ""}`,
  confirmCard: "قالب",
  valuesLabel: "القيم",
};

export const waTemplateEn: WaTemplateCopy = {
  valuesSec: "Template values",
  valueFor: (v) => (/^\d+$/.test(v) ? `Value for {{${v}}}` : `Value for ${v}`),
  preview: "What the buyer will see",
  notSendable: {
    header_media: "This template has a picture, video or file in its header, so it cannot be sent from here yet.",
    header_variable: "This template has a variable in its header, so it cannot be sent from here yet.",
    button_value: "This template has a button with a value (a changing link or a copy code), so it cannot be sent from here yet.",
    component: "This kind of template cannot be sent from here yet.",
    variables: "The variables of this template are not numbered 1, 2, 3 in a row, so it cannot be sent.",
  },
  errors: {
    count: (n) => `This template needs ${n} value${n === 1 ? "" : "s"}.`,
    param: "Every value must be filled in (not empty, at most 512 characters).",
    tooLong: "The template text is longer than 1024 characters once filled in.",
    notFound: "This template was not found in this language on your account.",
    notApproved: "This template is not approved yet.",
    listFailed: "Could not load the templates. Try again.",
    unsupported: "This template cannot be sent from here yet.",
  },
  sent: "The template was sent.",
  noTemplates: "No templates.",
  listLine: (name, lang, status, vars) => `${name} (${lang}) - ${status}${vars ? ` - ${vars} value${vars === 1 ? "" : "s"}` : ""}`,
  confirmCard: "Template",
  valuesLabel: "Values",
};

export function waTemplateCopy(lang: Lang): WaTemplateCopy {
  return lang === "ar" ? waTemplateAr : lang === "en" ? waTemplateEn : waTemplateCkb;
}

/** The plain sentence for one refusal of sendWaTemplateMessage. Opt-in, STOP and not-connected come from the shared WhatsApp dictionary. */
export function waTemplateError(
  r: { reason: string; expected?: number; why?: string; error?: string },
  copy: WaTemplateCopy,
  shared: { notOptedIn: string; optedOut: string; notConnected: string; failed: (why: string) => string },
): string {
  switch (r.reason) {
    case "not_connected": return shared.notConnected;
    case "not_opted_in": return shared.notOptedIn;
    case "opted_out": return shared.optedOut;
    case "count": return copy.errors.count(r.expected ?? 0);
    case "param": return copy.errors.param;
    case "too_long": return copy.errors.tooLong;
    case "not_found": return copy.errors.notFound;
    case "not_approved": return copy.errors.notApproved;
    case "list_failed": return copy.errors.listFailed;
    case "unsupported": return (r.why && copy.notSendable[r.why]) || copy.errors.unsupported;
    default: return shared.failed(r.error ?? "");
  }
}
