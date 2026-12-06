// Words for the WhatsApp payment-method warning (G-32). Kept out of the shared wa.* dictionaries, like the ice breakers (G-28).
// One type covers all three languages, so the keys cannot drift apart.
import type { Lang } from "@/lib/i18n/lang";

export const waPaymentCkb = {
  title: "پێویستە پارەدان ڕێکبخەیت",
  body: "واتسئاپ هیچ شێوازێکی پارەدان بۆ ئەم هەژمارە نابینێت. ئەگەر ڕێکنەخەیت، دوای تەواوبوونی بڕی خۆڕایی، نامە خزمەتگوزارییەکان ڕادەوەستن. لە بەڕێوەبەری واتسئاپ (WhatsApp Manager) زیادی بکە.",
};

export const waPaymentAr: PaymentCopy = {
  title: "أضف وسيلة دفع لحساب واتساب",
  body: "لا يظهر لواتساب أي وسيلة دفع مرتبطة بهذا الحساب. إن لم تُضف واحدة، ستتوقف رسائل الخدمة بعد نفاد الحد المجاني الشهري. أضفها من مدير واتساب (WhatsApp Manager).",
};

export const waPaymentEn: PaymentCopy = {
  title: "Add a payment method to WhatsApp",
  body: "WhatsApp shows no payment method on this account. Without one, service messages stop once the free monthly allowance is used. Add one in WhatsApp Manager.",
};

export type PaymentCopy = typeof waPaymentCkb;

export function waPaymentCopy(lang: Lang): PaymentCopy {
  return lang === "ar" ? waPaymentAr : lang === "en" ? waPaymentEn : waPaymentCkb;
}
