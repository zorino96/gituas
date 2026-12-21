// The words of the partner dashboard (/partner) in the three languages. Kurdish is Sorani in Arabic script, in plain words.
// Numbers are shown the way the language writes them (Arabic-Indic digits for Sorani and Arabic, Latin digits for English); dates, months,
// links and e-mail addresses stay Latin and are wrapped to read left to right (see src/app/partner/ltr.tsx).
import { num } from "./num";
import type { Lang } from "./lang";

export interface PartnerWords {
  brand: string;
  metaTitle: string;
  login: {
    title: string;
    sub: string;
    email: string;
    send: string;
    sending: string;
    sentText: string;
    code: string;
    verify: string;
    verifying: string;
    noMail: string;
    resend: string;
    resendIn: (seconds: string) => string;
    minuteHint: string;
    changeEmail: string;
    unavailable: string;
  };
  dash: {
    hello: (name: string) => string;
    intro: string;
    linkTitle: string;
    linkHint: string;
    copy: string;
    copied: string;
    copyFailed: string;
    qrTitle: string;
    qrAlt: string;
    kpiClicks: string;
    kpiSignups: string;
    kpiPaid: string;
    kpiTotal: string;
    visitsNote: string;
    perPlanTitle: string;
    colPlan: string;
    colPayments: string;
    colAmount: string;
    emptyPlans: string;
    monthsTitle: string;
    colMonth: string;
    colVisits: string;
    colSignups: string;
    colPaying: string;
    rowsTitle: string;
    shop: (n: string) => string;
    joined: string;
    paidLabel: string;
    notPaid: string;
    rowsEmpty: string;
    iqd: string;
    privacy: string;
    signOut: string;
    loadFailed: string;
  };
}

export const PARTNER_WORDS: Record<Lang, PartnerWords> = {
  ckb: {
    brand: "Gituas · هاوبەش",
    metaTitle: "داشبۆردی هاوبەش · Gituas",
    login: {
      title: "چوونەژوورەوەی هاوبەش",
      sub: "ئیمەیڵەکەت بنووسە کە لای ئێمە تۆمارکراوە. کۆدێکی ٦ ژمارەیی بۆی دەنێرین.",
      email: "ئیمەیڵ",
      send: "ناردنی کۆد",
      sending: "دەنێردرێت…",
      sentText: "ئەگەر ئەم ئیمەیڵە هی هاوبەشێک بێت، کۆدێکی ٦ ژمارەیی بۆی نێردرا.",
      code: "کۆدی ناو ئیمەیڵ",
      verify: "چوونەژوورەوە",
      verifying: "دەپشکنرێت…",
      noMail: "ئیمەیڵەکەت نەگەیشت؟ سپامەکەت بپشکنە، یان",
      resend: "کۆدێکی تر بنێرە",
      resendIn: (s) => `دەتوانیت دوای ${s} چرکە دووبارە داوا بکەیتەوە`,
      minuteHint: "هەر یەک خولەک جارێک دەتوانیت کۆد داوا بکەیت.",
      changeEmail: "گۆڕینی ئیمەیڵ",
      unavailable: "ئێستا بەردەست نییە.",
    },
    dash: {
      hello: (name) => `سڵاو، ${name}`,
      intro: "ئەمە باری لینکەکەتە. تەنها ژمارەکان دەبینیت: هەرگیز نازانیت کەسەکان کێن.",
      linkTitle: "لینکەکەت",
      linkHint: "ئەم لینکە بڵاو بکەرەوە. هەر کەسێک بیکاتەوە و دواتر خۆی تۆمار بکات، تا ٦٠ ڕۆژ بۆ تۆ دەژمێردرێت.",
      copy: "کۆپی کردنی لینک",
      copied: "کۆپی کرا",
      copyFailed: "کۆپی نەکرا",
      qrTitle: "کۆدی QR",
      qrAlt: "کۆدی QR ی لینکەکەت",
      kpiClicks: "کردنەوەی لینک",
      kpiSignups: "خۆتۆمارکردن",
      kpiPaid: "کڕیاری پارەدەر",
      kpiTotal: "کۆی پارەی دراو",
      visitsNote: "هەر وێبگەڕێک ڕۆژانە یەک جار دەژمێردرێت.",
      perPlanTitle: "پارەدان بەپێی پلان",
      colPlan: "پلان",
      colPayments: "جار",
      colAmount: "بڕ",
      emptyPlans: "هێشتا هیچ پارەدانێک نییە.",
      monthsTitle: "١٢ مانگی دوایی",
      colMonth: "مانگ",
      colVisits: "کردنەوە",
      colSignups: "خۆتۆمارکردن",
      colPaying: "پارەدەر",
      rowsTitle: "ئەو کەسانەی هاتنە ژوورەوە",
      shop: (n) => `دوکان ${n}`,
      joined: "کاتی هاتن",
      paidLabel: "پارەی داوە",
      notPaid: "هێشتا پارەی نەداوە",
      rowsEmpty: "هێشتا کەس خۆی تۆمار نەکردووە. کە کرا، لێرە دەردەکەوێت.",
      iqd: "دینار",
      privacy: "تەنها ژمارەکان دەبینیت. ناو، ئیمەیڵ، ژمارەی تەلەفۆن و ناوی دوکانی کڕیارەکان هەرگیز پیشان نادرێن.",
      signOut: "چوونەدەرەوە",
      loadFailed: "نەتوانرا ژمارەکان بهێنرێن. کەمێکی تر دووبارە هەوڵبدەوە.",
    },
  },
  ar: {
    brand: "Gituas · الشركاء",
    metaTitle: "لوحة الشريك · Gituas",
    login: {
      title: "تسجيل دخول الشريك",
      sub: "اكتب البريد الإلكتروني المسجّل لدينا. سنرسل إليه رمزاً من 6 أرقام.",
      email: "البريد الإلكتروني",
      send: "إرسال الرمز",
      sending: "جارٍ الإرسال…",
      sentText: "إذا كان هذا البريد لشريك، فقد أُرسل إليه رمز من 6 أرقام.",
      code: "الرمز في بريدك",
      verify: "دخول",
      verifying: "جارٍ التحقق…",
      noMail: "لم يصلك البريد؟ تحقق من البريد المزعج، أو",
      resend: "أرسل رمزاً آخر",
      resendIn: (s) => `يمكنك الطلب مجدداً بعد ${s} ثانية`,
      minuteHint: "يمكن طلب رمز جديد مرة كل دقيقة.",
      changeEmail: "تغيير البريد",
      unavailable: "غير متاح الآن.",
    },
    dash: {
      hello: (name) => `مرحباً، ${name}`,
      intro: "هذه حالة رابطك. ترى الأرقام فقط: لا تعرف أبداً من هم الأشخاص.",
      linkTitle: "رابطك",
      linkHint: "شارك هذا الرابط. كل من يفتحه ثم يسجّل بعد ذلك يُحتسب لك لمدة 60 يوماً.",
      copy: "نسخ الرابط",
      copied: "تم النسخ",
      copyFailed: "تعذّر النسخ",
      qrTitle: "رمز QR",
      qrAlt: "رمز QR لرابطك",
      kpiClicks: "زيارات الرابط",
      kpiSignups: "التسجيلات",
      kpiPaid: "عملاء دفعوا",
      kpiTotal: "إجمالي المدفوع",
      visitsNote: "تُحتسب زيارة واحدة لكل متصفح في اليوم.",
      perPlanTitle: "المدفوع حسب الخطة",
      colPlan: "الخطة",
      colPayments: "الدفعات",
      colAmount: "المبلغ",
      emptyPlans: "لا توجد مدفوعات بعد.",
      monthsTitle: "آخر 12 شهراً",
      colMonth: "الشهر",
      colVisits: "الزيارات",
      colSignups: "التسجيلات",
      colPaying: "دافعون",
      rowsTitle: "من انضمّ",
      shop: (n) => `متجر ${n}`,
      joined: "تاريخ الانضمام",
      paidLabel: "دفع",
      notPaid: "لم يدفع بعد",
      rowsEmpty: "لا توجد تسجيلات بعد. ستظهر هنا.",
      iqd: "دينار",
      privacy: "ترى الأرقام فقط. لا تُعرض أبداً أسماء العملاء أو بريدهم أو هواتفهم أو أسماء متاجرهم.",
      signOut: "تسجيل الخروج",
      loadFailed: "تعذّر تحميل الأرقام. حاول بعد قليل.",
    },
  },
  en: {
    brand: "Gituas Partners",
    metaTitle: "Partner dashboard · Gituas",
    login: {
      title: "Partner sign-in",
      sub: "Enter the e-mail address we have for you. We will send a 6-digit code to it.",
      email: "E-mail",
      send: "Send code",
      sending: "Sending…",
      sentText: "If this e-mail belongs to a partner, a 6-digit code was sent to it.",
      code: "Code from your e-mail",
      verify: "Sign in",
      verifying: "Checking…",
      noMail: "No e-mail yet? Check your spam folder, or",
      resend: "send another code",
      resendIn: (s) => `You can ask again in ${s} s`,
      minuteHint: "A new code can be asked for once a minute.",
      changeEmail: "Change e-mail",
      unavailable: "This is not available right now.",
    },
    dash: {
      hello: (name) => `Hello, ${name}`,
      intro: "This is how your link is doing. You see counts only: you never see who the people are.",
      linkTitle: "Your link",
      linkHint: "Share this link. Anyone who opens it and then signs up is counted for you for 60 days.",
      copy: "Copy link",
      copied: "Copied",
      copyFailed: "Could not copy",
      qrTitle: "QR code",
      qrAlt: "QR code of your link",
      kpiClicks: "Link visits",
      kpiSignups: "Sign-ups",
      kpiPaid: "Paying customers",
      kpiTotal: "Total paid",
      visitsNote: "One visit is counted per browser per day.",
      perPlanTitle: "Paid, by plan",
      colPlan: "Plan",
      colPayments: "Payments",
      colAmount: "Amount",
      emptyPlans: "No payments yet.",
      monthsTitle: "Last 12 months",
      colMonth: "Month",
      colVisits: "Visits",
      colSignups: "Sign-ups",
      colPaying: "Paying",
      rowsTitle: "People who came in",
      shop: (n) => `Shop ${n}`,
      joined: "Joined",
      paidLabel: "Paid",
      notPaid: "Not paid yet",
      rowsEmpty: "No sign-ups yet. They will show up here.",
      iqd: "IQD",
      privacy: "You see counts only. Customers' names, e-mails, phone numbers and shop names are never shown.",
      signOut: "Sign out",
      loadFailed: "The numbers could not be loaded. Try again in a moment.",
    },
  },
};

/** A whole number the way the language writes it. */
export function partnerNum(lang: Lang, n: number): string {
  return lang === "en" ? n.toLocaleString("en-US") : num(n);
}

/** An amount in Iraqi dinars: "168,500 IQD" (Latin digits and IQD in English, Arabic-Indic digits and "دینار" / "دينار" otherwise). */
export function partnerIqd(lang: Lang, n: number, words: Pick<PartnerWords["dash"], "iqd"> = PARTNER_WORDS[lang].dash): string {
  return `${partnerNum(lang, n)} ${words.iqd}`;
}
