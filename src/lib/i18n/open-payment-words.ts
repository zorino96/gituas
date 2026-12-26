// The card on the billing page about a payment that was started and not finished, in the three languages.
// {plan} is what was being bought and its dollar price, put in by the card.
// And the line on the sign-in page for whoever comes back from Wayl without an account here: they paid with a link someone sent them.
import type { Lang } from "./lang";

export interface OpenPaymentWords {
  title: string;
  line: string;
  finish: string;
  copy: string;
  copied: string;
}

/** Wayl sends every payer back to the billing page, so without a sign-in they land on the sign-in page with this address to go on to. */
export const cameFromPaying = (next: string): boolean => /^\/app\/billing\?(?:[^#]*&)?invoice=/.test(next);

/** Says "when", not "it is paid": the page does not know how the payment ended. */
export const PAYER_WORDS: Record<Lang, string> = {
  ckb: "ئەگەر پارەت بۆ کەسێکی تر دا، دەتوانیت ئەم پەڕەیە دابخەیت: کە پارەدانەکە تەواو بوو، خۆی لە هەژمارەکەی ئەودا چالاک دەبێت. ئەگەر هەژمارەکە هی خۆتە، لێرە بچۆ ژوورەوە.",
  ar: "إذا دفعت عن شخص آخر، يمكنك إغلاق هذه الصفحة: عند اكتمال الدفع يُفعَّل ذلك في حسابه تلقائياً. وإذا كان الحساب لك، سجّل الدخول هنا.",
  en: "If you paid for someone else, you can close this page: once the payment is complete, it is switched on in their account by itself. If the account is yours, sign in here.",
};

export const OPEN_PAYMENT_WORDS: Record<Lang, OpenPaymentWords> = {
  ckb: {
    title: "پارەدانێکی تەواونەکراوت هەیە: {plan}",
    line: "لینکەکە هێشتا کار دەکات. ئەگەر خۆت کارتت نییە، بینێرە بۆ کەسێک کە کارتی هەیە.",
    finish: "تەواوکردنی پارەدان",
    copy: "کۆپیکردنی لینک",
    copied: "کۆپی کرا",
  },
  ar: {
    title: "لديك عملية دفع غير مكتملة: {plan}",
    line: "الرابط ما زال يعمل. إذا لم تكن لديك بطاقة، أرسله إلى شخص لديه بطاقة.",
    finish: "إكمال الدفع",
    copy: "نسخ الرابط",
    copied: "تم النسخ",
  },
  en: {
    title: "You have an unfinished payment: {plan}",
    line: "The link still works. If you have no card yourself, send it to someone who has one.",
    finish: "Finish the payment",
    copy: "Copy the link",
    copied: "Copied",
  },
};
