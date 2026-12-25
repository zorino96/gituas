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
  /** The commission (half of the profit of every sale): the same words on the partner's page and the owner's page. */
  earn: {
    title: string;
    /** The one plain line: half of the profit, what that means. */
    explain: string;
    pending: string;
    pendingHint: string;
    earned: string;
    earnedHint: string;
    paidOut: string;
    balance: string;
    balanceHint: string;
    salesTitle: string;
    salesEmpty: string;
    colShop: string;
    colPlan: string;
    colDate: string;
    colRevenue: string;
    colFee: string;
    colCosts: string;
    colProfit: string;
    colShare: string;
    colStatus: string;
    statusPending: string;
    statusEarned: string;
    /** "Period ends 2026-12-30" */
    endsOn: string;
    detailsTitle: string;
    partAi: string;
    partPictures: string;
    partVideos: string;
    partVoice: string;
    partInfra: string;
    basisRecorded: string;
    basisCounted: string;
    basisAssumed: string;
    basisIncluded: string;
    /** "of which 1,200 IQD is the rest of the month at the plan's expected cost" */
    restNote: (amount: string) => string;
    estimateNote: string;
    payoutsTitle: string;
    payoutsEmpty: string;
    colPaidOn: string;
    colNote: string;
    unavailable: string;
    // The owner's payout form ("mark paid").
    markPaid: string;
    amount: string;
    paidOn: string;
    note: string;
    save: string;
    saving: string;
    saved: string;
    badAmount: string;
    tooMuch: (balance: string) => string;
    badDate: string;
    owedNow: string;
    // The owner's "void sale" (a refunded customer).
    statusVoided: string;
    voidNote: string;
    voidSale: string;
    voidReason: string;
    voidConfirm: string;
    voiding: string;
    voidDone: string;
    badReason: string;
    voidedWhy: (reason: string) => string;
  };
  /** The owner's page /app/partners (and its link in Settings). */
  owner: {
    settingsSec: string;
    open: string;
    title: string;
    sub: string;
    createTitle: string;
    name: string;
    email: string;
    emailHint: string;
    code: string;
    codeHint: string;
    add: string;
    adding: string;
    added: string;
    badName: string;
    badEmail: string;
    badCode: string;
    taken: string;
    notAllowed: string;
    failed: string;
    colPartner: string;
    colCode: string;
    colVisits: string;
    colSignups: string;
    colPaying: string;
    colAmount: string;
    colStatus: string;
    active: string;
    off: string;
    copy: string;
    copied: string;
    copyFailed: string;
    total: string;
    none: string;
    loadFailed: string;
    note: string;
    iqd: string;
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
      sentText: "ئەگەر ئەم ئیمەیڵە هی هاوبەشێک بێت، کۆدێکی ٦ ژمارەیی بۆی نێردرا. ئەگەر هیچ نەگەیشت، لەوانەیە ئیمەیڵەکە تۆمار نەکرابێت؛ لەو کەسە بپرسە کە لینکەکەی پێداویت.",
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
      privacy: "تەنها ژمارە و بڕەکان دەبینیت. ناو، ئیمەیڵ، ژمارەی تەلەفۆن و ناوی دوکانی کڕیارەکان هەرگیز پیشان نادرێن.",
      signOut: "چوونەدەرەوە",
      loadFailed: "نەتوانرا ژمارەکان بهێنرێن. کەمێکی تر دووبارە هەوڵبدەوە.",
    },
    earn: {
      title: "قازانجی تۆ",
      explain: "تۆ نیوەی قازانج وەردەگریت: ئەوەی کڕیار داویەتی، کەم بکە لێی کارمزی پارەدان و ئەو تێچووەی ئەم کڕیارە بۆ ئێمەی هەبووە.",
      pending: "چاوەڕوان",
      pendingHint: "هێشتا کۆتایی نییە: کاتی پارەدراوی کڕیار هێشتا بەردەوامە، یان ئەو مانگەی تێیدا تەواو بووە هێشتا کۆتایی نەهاتووە. ئەگەر کڕیار پلانی گۆڕیبێت، پارەدانی پێشوو لەوانەیە تا کۆتایی کاتی پلانە نوێیەکە چاوەڕێ بکات.",
      earned: "بەدەستهاتوو",
      earnedHint: "کۆتایی بووە و گۆڕانی بەسەردا نایەت.",
      paidOut: "پێدراوە",
      balance: "ماوە بۆ پێدان",
      balanceHint: "بەدەستهاتوو کەم بکە لەوەی پێدراوە.",
      salesTitle: "فرۆشتنەکان و بەشی تۆ",
      salesEmpty: "هێشتا هیچ فرۆشتنێک نییە.",
      colShop: "دوکان",
      colPlan: "پلان",
      colDate: "بەروار",
      colRevenue: "پارەی دراو",
      colFee: "کارمزی پارەدان",
      colCosts: "تێچوو",
      colProfit: "قازانج",
      colShare: "بەشی تۆ",
      colStatus: "دۆخ",
      statusPending: "بەردەوامە",
      statusEarned: "کۆتایی",
      endsOn: "مانگی پارەدراو کۆتایی دێت لە",
      detailsTitle: "تێچووەکان چۆن ژمێردران",
      partAi: "بەکارهێنانی AI",
      partPictures: "وێنەی AI",
      partVideos: "ڤیدیۆی AI",
      partVoice: "نامەی دەنگی",
      partInfra: "سێرڤەر و پشتگیری",
      basisRecorded: "پێوراوە بۆ ئەم کڕیارە",
      basisCounted: "ژمارەکەی ڕاستە، نرخی یەکە خەمڵێنراوە",
      basisAssumed: "خەمڵێنراوە، بۆ هەر کڕیارێک نەپێوراوە",
      basisIncluded: "لەناو بەکارهێنانی AI دایە",
      restNote: (a) => `لەمەدا ${a} بەشی ماوەی مانگەکەیە بە تێچووی چاوەڕوانکراوی پلانەکە.`,
      estimateNote: "بڕی چاوەڕوان خەمڵاندنە: تێچووی تا ئێستا کۆ دەکرێتەوە و ماوەی مانگەکە بە تێچووی چاوەڕوانکراوی پلانەکە دادەنرێت. کە مانگەکە تەواو بوو، دەبێتە کۆتایی.",
      payoutsTitle: "ئەوەی پێت دراوە",
      payoutsEmpty: "هێشتا هیچ پارەیەک نەدراوە.",
      colPaidOn: "بەرواری پێدان",
      colNote: "تێبینی",
      unavailable: "نەتوانرا قازانجەکان بهێنرێن. کەمێکی تر دووبارە هەوڵبدەوە.",
      markPaid: "پێدانی پارە",
      amount: "بڕی پێدراو (دینار)",
      paidOn: "بەرواری پێدان",
      note: "تێبینی (دڵخوازانە)",
      save: "تۆمارکردنی پێدان",
      saving: "تۆمار دەکرێت…",
      saved: "پێدان تۆمار کرا.",
      badAmount: "بڕێکی دروست بنووسە (ژمارەی تەواو، لە سفر زیاتر).",
      tooMuch: (b) => `ئەم بڕە لە ماوە زیاترە. ماوە بۆ پێدان: ${b}.`,
      badDate: "بەروارەکە دروست نییە.",
      owedNow: "ماوە بۆ پێدان",
      statusVoided: "هەڵوەشێنراوەتەوە",
      voidNote: "ئەگەر پارەی کڕیارێکت گەڕاندەوە، فرۆشتنەکە لێرە هەڵبوەشێنەرەوە.",
      voidSale: "هەڵوەشاندنەوەی فرۆشتن",
      voidReason: "هۆکار (کورت)",
      voidConfirm: "ئەم فرۆشتنە هەڵبوەشێنەرەوە",
      voiding: "هەڵدەوەشێتەوە…",
      voidDone: "فرۆشتنەکە هەڵوەشێنرایەوە.",
      badReason: "هۆکارێکی کورت بنووسە.",
      voidedWhy: (r) => `هەڵوەشێنراوەتەوە: ${r}`,
    },
    owner: {
      settingsSec: "هاوبەشەکان",
      open: "کردنەوەی هاوبەشەکان",
      title: "هاوبەشەکان",
      sub: "لینکێک بدە بە کەسێک و داشبۆردێکی بۆ دروست دەکرێت تا ببینێت چەند کەس هاتوون و چەند کەس پارەیان داوە. ژمارەکان و نیوەی قازانجی هەر فرۆشێک دەبینن، بەڵام قەت ناوی کڕیاران نابینن.",
      createTitle: "زیادکردنی هاوبەش",
      name: "ناو",
      email: "ئیمەیڵ",
      emailHint: "کۆدی چوونەژوورەوەی هاوبەش بۆ ئەم ئیمەیڵە دەچێت. تەنها ئەو ئیمەیڵانەی لێرە زیاد دەکرێن کۆد وەردەگرن.",
      code: "کۆدی لینک",
      codeHint: "تەنها پیتی بچووکی ئینگلیزی، ژمارە و هێڵ (-)، لە ٣ بۆ ٣٢ پیت.",
      add: "زیادکردن",
      adding: "زیاد دەکرێت…",
      added: "هاوبەش زیاد کرا.",
      badName: "ناوەکە بنووسە (تا ٨٠ پیت).",
      badEmail: "ئیمەیڵەکە دروست نییە.",
      badCode: "کۆدەکە دروست نییە: ٣ بۆ ٣٢ پیت، تەنها a-z و ٠-٩ و هێڵ.",
      taken: "ئەم کۆدە یان ئەم ئیمەیڵە پێشتر بەکارهاتووە.",
      notAllowed: "ئەمە تەنها بۆ خاوەنی پلاتفۆرمە.",
      failed: "نەکرا. دووبارە هەوڵبدەوە.",
      colPartner: "هاوبەش",
      colCode: "کۆد",
      colVisits: "کردنەوە",
      colSignups: "خۆتۆمارکردن",
      colPaying: "پارەدەر",
      colAmount: "کۆی پارە",
      colStatus: "دۆخ",
      active: "کارا",
      off: "کوژاوە",
      copy: "کۆپی کردنی لینک",
      copied: "کۆپی کرا",
      copyFailed: "کۆپی نەکرا",
      total: "کۆی گشتی",
      none: "هێشتا هیچ هاوبەشێک نییە.",
      loadFailed: "نەتوانرا ژمارەکان بهێنرێن.",
      note: "کاتێک هاوبەشێک دەکوژێنیتەوە، لینکەکەی ناژمێرێت و کەسی نوێ بۆی تۆمار ناکرێت، بەڵام ژمارە کۆنەکان دەمێننەوە. بەشی هاوبەشەکان لە قازانج لە خوارەوە دەبینرێت و پارەدان بە دەست تۆمار دەکرێت.",
      iqd: "دینار",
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
      sentText: "إذا كان هذا البريد لشريك، فقد أُرسل إليه رمز من 6 أرقام. إن لم يصلك شيء فقد لا يكون البريد مسجّلاً؛ اسأل من أعطاك الرابط.",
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
      privacy: "ترى الأرقام والمبالغ فقط. لا تُعرض أبداً أسماء العملاء أو بريدهم أو هواتفهم أو أسماء متاجرهم.",
      signOut: "تسجيل الخروج",
      loadFailed: "تعذّر تحميل الأرقام. حاول بعد قليل.",
    },
    earn: {
      title: "عمولتك",
      explain: "تحصل على نصف الربح: ما دفعه العميل، مطروحاً منه رسوم الدفع وما كلّفه هذا العميل لنا.",
      pending: "قيد الانتظار",
      pendingHint: "ليس نهائياً بعد: المدة التي دفعها العميل ما زالت جارية، أو لم ينتهِ بعد الشهر الذي انتهت فيه. وإذا غيّر العميل باقته فقد تنتظر الدفعة السابقة حتى تنتهي مدة الباقة الجديدة.",
      earned: "مستحق",
      earnedHint: "نهائي ولا يتغير.",
      paidOut: "مدفوع لك",
      balance: "الرصيد المتبقي",
      balanceHint: "المستحق ناقص ما دُفع لك.",
      salesTitle: "المبيعات وحصتك",
      salesEmpty: "لا توجد مبيعات بعد.",
      colShop: "المتجر",
      colPlan: "الخطة",
      colDate: "التاريخ",
      colRevenue: "المدفوع",
      colFee: "رسوم الدفع",
      colCosts: "التكاليف",
      colProfit: "الربح",
      colShare: "حصتك",
      colStatus: "الحالة",
      statusPending: "جارٍ",
      statusEarned: "نهائي",
      endsOn: "ينتهي الشهر المدفوع في",
      detailsTitle: "كيف حُسبت التكاليف",
      partAi: "استخدام الذكاء الاصطناعي",
      partPictures: "صور الذكاء الاصطناعي",
      partVideos: "فيديوهات الذكاء الاصطناعي",
      partVoice: "الرسائل الصوتية",
      partInfra: "الاستضافة والدعم",
      basisRecorded: "مقاس لهذا العميل",
      basisCounted: "العدد فعلي وسعر الوحدة مفترض",
      basisAssumed: "مفترض، غير مقاس لكل عميل",
      basisIncluded: "مشمول في استخدام الذكاء الاصطناعي",
      restNote: (a) => `منها ${a} هي باقي الشهر بالتكلفة المتوقعة للخطة.`,
      estimateNote: "المبلغ قيد الانتظار تقدير: تُجمع التكاليف حتى الآن ويُحسب باقي الشهر بالتكلفة المتوقعة للخطة. عند انتهاء الشهر يصبح نهائياً.",
      payoutsTitle: "ما دُفع لك",
      payoutsEmpty: "لم يُدفع لك شيء بعد.",
      colPaidOn: "تاريخ الدفع",
      colNote: "ملاحظة",
      unavailable: "تعذّر تحميل العمولة. حاول بعد قليل.",
      markPaid: "تسجيل دفعة",
      amount: "المبلغ المدفوع (دينار)",
      paidOn: "تاريخ الدفع",
      note: "ملاحظة (اختيارية)",
      save: "حفظ الدفعة",
      saving: "جارٍ الحفظ…",
      saved: "تم تسجيل الدفعة.",
      badAmount: "اكتب مبلغاً صحيحاً (عدد صحيح أكبر من صفر).",
      tooMuch: (b) => `المبلغ أكبر من الرصيد. المتبقي للدفع: ${b}.`,
      badDate: "التاريخ غير صحيح.",
      owedNow: "المتبقي للدفع",
      statusVoided: "ملغاة",
      voidNote: "إذا أعدت المال لعميل، ألغِ البيع هنا.",
      voidSale: "إلغاء البيع",
      voidReason: "السبب (قصير)",
      voidConfirm: "إلغاء هذا البيع",
      voiding: "جارٍ الإلغاء…",
      voidDone: "تم إلغاء البيع.",
      badReason: "اكتب سببًا قصيرًا.",
      voidedWhy: (r) => `ملغاة: ${r}`,
    },
    owner: {
      settingsSec: "الشركاء",
      open: "فتح الشركاء",
      title: "الشركاء",
      sub: "أعطِ رابطاً لشخص فتُنشأ له لوحة يرى فيها كم شخصاً جاء وكم دفع. يرى الأرقام ونصف ربح كل عملية بيع، ولا يرى أسماء العملاء أبداً.",
      createTitle: "إضافة شريك",
      name: "الاسم",
      email: "البريد الإلكتروني",
      emailHint: "رمز دخول الشريك يُرسل إلى هذا البريد. لا يصل الرمز إلا إلى العناوين المضافة هنا.",
      code: "رمز الرابط",
      codeHint: "أحرف إنجليزية صغيرة وأرقام وشرطة (-)، من 3 إلى 32 حرفاً.",
      add: "إضافة",
      adding: "جارٍ الإضافة…",
      added: "تمت إضافة الشريك.",
      badName: "اكتب الاسم (حتى 80 حرفاً).",
      badEmail: "البريد الإلكتروني غير صالح.",
      badCode: "الرمز غير صالح: من 3 إلى 32 حرفاً، a-z وأرقام وشرطة فقط.",
      taken: "هذا الرمز أو هذا البريد مستخدم من قبل.",
      notAllowed: "هذا لمالك المنصة فقط.",
      failed: "لم ينجح. حاول مرة أخرى.",
      colPartner: "الشريك",
      colCode: "الرمز",
      colVisits: "الزيارات",
      colSignups: "التسجيلات",
      colPaying: "دافعون",
      colAmount: "إجمالي المبلغ",
      colStatus: "الحالة",
      active: "فعّال",
      off: "متوقف",
      copy: "نسخ الرابط",
      copied: "تم النسخ",
      copyFailed: "تعذّر النسخ",
      total: "المجموع",
      none: "لا يوجد شركاء بعد.",
      loadFailed: "تعذّر تحميل الأرقام.",
      note: "عند إيقاف شريك يتوقف رابطه عن العدّ وعن تسجيل أشخاص جدد له، وتبقى أرقامه القديمة. تظهر العمولة أدناه ويُسجَّل ما يُدفع يدوياً.",
      iqd: "دينار",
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
      sentText: "If this e-mail belongs to a partner, a 6-digit code was sent to it. If nothing arrives, the address may not be registered: ask the person who gave you your link.",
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
      privacy: "You see counts and amounts only. Customers' names, e-mails, phone numbers and shop names are never shown.",
      signOut: "Sign out",
      loadFailed: "The numbers could not be loaded. Try again in a moment.",
    },
    earn: {
      title: "Your commission",
      explain: "You get half of the profit: what the customer paid, minus the payment fee and what that customer cost us.",
      pending: "Pending",
      pendingHint: "Not final yet: the customer's paid time is still running, or the calendar month it ended in is not over. After a change of plan, the earlier payment may wait until the new plan's time ends.",
      earned: "Earned",
      earnedHint: "Final. It does not change any more.",
      paidOut: "Paid out to you",
      balance: "Balance",
      balanceHint: "Earned minus what was paid out to you.",
      salesTitle: "Sales and your share",
      salesEmpty: "No sales yet.",
      colShop: "Shop",
      colPlan: "Plan",
      colDate: "Date",
      colRevenue: "Paid",
      colFee: "Payment fee",
      colCosts: "Costs",
      colProfit: "Profit",
      colShare: "Your share",
      colStatus: "Status",
      statusPending: "Running",
      statusEarned: "Final",
      endsOn: "The paid month ends on",
      detailsTitle: "How the costs were counted",
      partAi: "AI use",
      partPictures: "AI pictures",
      partVideos: "AI videos",
      partVoice: "Voice notes",
      partInfra: "Hosting and support",
      basisRecorded: "measured for this customer",
      basisCounted: "counted for this customer, unit price assumed",
      basisAssumed: "assumed, not measured per customer",
      basisIncluded: "included in AI use",
      restNote: (a) => `Of this, ${a} is the rest of the month at the plan's expected cost.`,
      estimateNote: "A pending amount is an estimate: the costs so far plus the rest of the month at the plan's expected cost. When the month ends it becomes final.",
      payoutsTitle: "Paid out to you",
      payoutsEmpty: "Nothing has been paid out yet.",
      colPaidOn: "Paid on",
      colNote: "Note",
      unavailable: "The commission could not be loaded. Try again in a moment.",
      markPaid: "Mark paid",
      amount: "Amount paid (IQD)",
      paidOn: "Paid on",
      note: "Note (optional)",
      save: "Save payout",
      saving: "Saving…",
      saved: "Payout saved.",
      badAmount: "Write a valid amount (a whole number above zero).",
      tooMuch: (b) => `That is more than the balance. Left to pay: ${b}.`,
      badDate: "The date is not valid.",
      owedNow: "Left to pay",
      statusVoided: "Voided",
      voidNote: "If you refund a customer, void the sale here.",
      voidSale: "Void sale",
      voidReason: "Reason (short)",
      voidConfirm: "Void this sale",
      voiding: "Voiding…",
      voidDone: "The sale is voided.",
      badReason: "Write a short reason.",
      voidedWhy: (r) => `Voided: ${r}`,
    },
    owner: {
      settingsSec: "Partners",
      open: "Open Partners",
      title: "Partners",
      sub: "Give a link to someone and they get a dashboard that shows how many people came in and how many paid, and half the profit of each sale. They never see who the customers are.",
      createTitle: "Add a partner",
      name: "Name",
      email: "E-mail",
      emailHint: "The partner's sign-in code is sent to this address. Only addresses added here receive a code.",
      code: "Link code",
      codeHint: "Lowercase English letters, digits and a hyphen (-), 3 to 32 characters.",
      add: "Add partner",
      adding: "Adding…",
      added: "Partner added.",
      badName: "Write a name (up to 80 characters).",
      badEmail: "The e-mail address is not valid.",
      badCode: "The code is not valid: 3 to 32 characters, a-z, 0-9 and hyphen only.",
      taken: "This code or e-mail is already used.",
      notAllowed: "This is for the platform owner only.",
      failed: "That did not work. Try again.",
      colPartner: "Partner",
      colCode: "Code",
      colVisits: "Visits",
      colSignups: "Sign-ups",
      colPaying: "Paying",
      colAmount: "Total paid",
      colStatus: "Status",
      active: "Active",
      off: "Off",
      copy: "Copy link",
      copied: "Copied",
      copyFailed: "Could not copy",
      total: "Total",
      none: "No partners yet.",
      loadFailed: "The numbers could not be loaded.",
      note: "A partner who is switched off stops counting and stops being credited with new sign-ups; the old numbers stay. Each partner's commission is shown below and payouts are entered by hand.",
      iqd: "IQD",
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
