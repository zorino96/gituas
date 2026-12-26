// The words of the "your payment was not finished" e-mail (half-paid.ts): to the buyer in their language, and the short note the
// platform owner gets about it (Sorani). The brand and the frame come from the billing mails (src/lib/mailer.ts).
import type { Lang } from "@/lib/i18n/lang";

export const HALF_PAID_WORDS: Record<
  Lang,
  {
    /** A plan's name with its price, inside the two lines below. A top-up's own name says its dollars. */
    plan: (label: string, price: string) => string;
    subject: (what: string) => string;
    lead: { plan: (what: string) => string; balance: (what: string) => string };
    noMoney: string;
    phone: string;
    /** Someone else may pay; a plan "switches on", a top-up is "added" to the balance. */
    someone: { plan: string; balance: string };
    stuck: string;
    button: string;
    why: string;
  }
> = {
  ckb: {
    plan: (label, price) => `پلانی ${label} (${price})`,
    subject: (what) => `پارەدانەکەت تەواو نەبوو: ${what}`,
    lead: {
      plan: (what) => `ویستت ${what} بکڕیت، بەڵام پارەدانەکە تەواو نەبوو.`,
      balance: (what) => `ویستت ${what} بکڕیت، بەڵام پارەدانەکە تەواو نەبوو.`,
    },
    noMoney: "تا ئێستا هیچ پارەیەکمان وەرنەگرتووە، و لینکەکە هێشتا کار دەکات.",
    phone: "Wayl سەرەتا ژمارەی مۆبایلەکەت داوا دەکات و کۆدێکت بە واتساپ بۆ دەنێرێت، پاشان پەڕەی پارەدان دەکرێتەوە.",
    someone: {
      plan: "ئەگەر خۆت کارتت نییە، لینکەکە بنێرە بۆ کەسێک کە کارتی هەیە. پلانەکە هەر بۆ هەژمارەکەی تۆ چالاک دەبێت.",
      balance: "ئەگەر خۆت کارتت نییە، لینکەکە بنێرە بۆ کەسێک کە کارتی هەیە. باڵانسەکە هەر بۆ هەژمارەکەی تۆ زیاد دەبێت.",
    },
    stuck: "ئەگەر لە هەر شوێنێک گیرت خوارد، وەڵامی ئەم ئیمەیڵە بدەوە، خۆمان یارمەتیت دەدەین.",
    button: "تەواوکردنی پارەدان",
    why: "بۆ ئەم پارەدانە تەنها ئەم ئیمەیڵەت بۆ دێت، چونکە لە Gituas دوگمەی پارەدانت داگرت.",
  },
  en: {
    plan: (label, price) => `${label} plan (${price})`,
    subject: (what) => `Your payment was not finished: ${what}`,
    lead: {
      plan: (what) => `You wanted to buy the ${what}, but the payment was not finished.`,
      balance: (what) => `You wanted to buy ${what}, but the payment was not finished.`,
    },
    noMoney: "We have not received any money, and your link still works.",
    phone: "Wayl first asks for your mobile number and sends a code on WhatsApp, then it opens the payment page.",
    someone: {
      plan: "If you have no card yourself, send the link to someone who has one. The plan is still added to your own workspace.",
      balance: "If you have no card yourself, send the link to someone who has one. The balance is still added to your own workspace.",
    },
    stuck: "If you get stuck anywhere, just answer this e-mail and we will help you.",
    button: "Finish the payment",
    why: "This is the only e-mail about this payment. You got it because you pressed pay on Gituas.",
  },
  ar: {
    plan: (label, price) => `خطة «${label}» (${price})`,
    subject: (what) => `لم تكتمل عملية الدفع: ${what}`,
    lead: {
      plan: (what) => `أردت شراء ${what}، لكن عملية الدفع لم تكتمل.`,
      balance: (what) => `أردت شراء ${what}، لكن عملية الدفع لم تكتمل.`,
    },
    noMoney: "لم يصلنا أي مبلغ، والرابط ما زال يعمل.",
    phone: "تطلب Wayl أولاً رقم هاتفك وترسل رمزاً عبر واتساب، ثم تفتح صفحة الدفع.",
    someone: {
      plan: "إذا لم تكن لديك بطاقة، أرسل الرابط إلى شخص لديه بطاقة. تُضاف الخطة إلى حسابك أنت.",
      balance: "إذا لم تكن لديك بطاقة، أرسل الرابط إلى شخص لديه بطاقة. يُضاف الرصيد إلى حسابك أنت.",
    },
    stuck: "إذا واجهت أي مشكلة، رد على هذه الرسالة وسنساعدك.",
    button: "إكمال الدفع",
    why: "هذه هي الرسالة الوحيدة عن هذه العملية. وصلتك لأنك ضغطت زر الدفع في Gituas.",
  },
};

/** The note to the platform owner: who pressed pay and did not finish. */
export const HALF_PAID_OWNER_WORDS = {
  subject: (workspace: string) => `پارەدان تەواو نەبوو: ${workspace}`,
  lead: "کەسێک دوگمەی پارەدانی داگرت و تەواوی نەکرد.",
  who: (workspace: string) => `کێ: ${workspace}`,
  what: (name: string) => `چی: ${name}`,
  price: (usd: string) => `نرخ: ${usd}`,
  when: (time: string) => `کات (بەغدا): ${time}`,
  email: (address: string) => `ئیمەیڵی کڕیار: ${address}`,
  sent: "ئیمەیڵ بۆ کڕیار: نێردرا.",
  notSent: "ئیمەیڵ بۆ کڕیار: نەنێردرا.",
};
