// Every sentence the comment batches say to the person (the card, the answer after Confirm, the one closing message of the thread), in
// Sorani, Arabic and English. Arabic must not use Kurdish-only letters. Plain data: nothing here touches the database or the network.

import type { Lang } from "@/lib/i18n/lang";

type Words = Record<Lang, string>;
type Say<A extends unknown[]> = Record<Lang, (...a: A) => string>;
const words = (ckb: string, ar: string, en: string): Words => ({ ckb, ar, en });
const say = <A extends unknown[]>(ckb: (...a: A) => string, ar: (...a: A) => string, en: (...a: A) => string): Say<A> => ({ ckb, ar, en });

/** The reasons a part of a batch did not go out, as short phrases for the closing message. */
export type BatchReason =
  | "already_replied"
  | "already_private"
  | "window"
  | "duplicate"
  | "gone"
  | "other_account"
  | "token"
  | "rate_limit"
  | "too_long"
  | "no_like"
  | "timeout"
  | "daily_limit"
  | "failed";

const REASON: Record<BatchReason, Words> = {
  already_replied: words("پێشتر وەڵام دراوەتەوە", "تم الرد عليه سابقاً", "already answered"),
  already_private: words("پێشتر نامەی تایبەتی بۆ نێردراوە", "أُرسلت له رسالة خاصة سابقاً", "already sent a private message"),
  window: words("کاتی ڕێگەپێدراو (٧ ڕۆژ) بەسەرچووە", "انتهت المهلة المسموحة (7 أيام)", "outside Meta's 7-day window"),
  duplicate: words("میتا تەنها یەک نامەی تایبەت ڕێگە دەدات", "تسمح ميتا برسالة خاصة واحدة فقط", "Meta allows one private message per comment"),
  other_account: words("کۆمێنتەکە لەسەر ئەم پەیج یان ئەکاونتە نییە", "التعليق ليس على هذه الصفحة أو الحساب", "the comment is not on the account this batch goes out from (send it again with that account)"),
  gone: words("کۆمێنتەکە نەماوە", "التعليق لم يعد موجوداً", "the comment is gone"),
  token: words("پەیوەندی هەژمارەکە پێویستی بە نوێکردنەوە هەیە", "الحساب يحتاج إلى إعادة ربط", "the account needs to be reconnected"),
  rate_limit: words("میتا ڕێگەی نەدا (سنووری خێرایی)", "حدّت ميتا السرعة", "Meta's rate limit"),
  too_long: words("نامەکە لە سنووری پلاتفۆرمەکە درێژترە", "النص أطول من المسموح", "the text is longer than the platform allows"),
  no_like: words("ئینستاگرام لایکی کۆمێنت ڕێگە نادات", "إنستغرام لا يسمح بالإعجاب بالتعليقات", "Instagram has no like for comments"),
  timeout: words("میتا وەڵامی نەدایەوە", "لم ترد ميتا", "Meta did not answer"),
  daily_limit: words("سنووری کارەکانی ئەمڕۆ تەواو بوو", "انتهى حد عمليات اليوم", "today's action limit was reached"),
  failed: words("نەنێردرا", "لم يُرسل", "it could not be sent"),
};

export const reasonWord = (r: string, lang: Lang): string => (REASON[r as BatchReason] ?? REASON.failed)[lang];

export const BULK = {
  label: words("وەڵامی کۆمێنتەکان ئامادە دەکەم…", "أجهّز الردود على التعليقات…", "Getting the comment replies ready…"),
  title: words("وەڵامدانەوەی چەند کۆمێنتێک", "الرد على عدة تعليقات", "Reply to several comments"),
  field: {
    platform: words("پلاتفۆرم", "المنصة", "Platform"),
    count: words("ژمارەی کۆمێنت", "عدد التعليقات", "Comments"),
    people: words("بۆ", "إلى", "To"),
    publicReply: words("وەڵامی گشتی", "الرد العلني", "Public reply"),
    privateMessage: words("نامەی تایبەت", "الرسالة الخاصة", "Private message"),
    like: words("لایک", "إعجاب", "Like"),
    note: words("تێبینی", "ملاحظة", "Note"),
    other: words("وەڵامی جیاواز", "ردود مختلفة", "Different texts"),
  },
  yes: words("بەڵێ، کۆمێنتەکان لایک دەکرێن", "نعم، يُعجب بالتعليقات", "Yes, the comments are liked"),
  /** On the card: how the batch is sent. */
  how: say(
    (n: number) => `${n} کۆمێنت لە پاشخانەوە دەنێردرێن، هەر خولەکێک چەند دانەیەک، تا کاتی تەواوبوون نامەیەک لێرە دەنووسم.`,
    (n: number) => `سيتم إرسال ${n} تعليقاً في الخلفية، بضعة ردود كل دقيقة، وسأكتب هنا رسالة عند الانتهاء.`,
    (n: number) => `${n} comments are sent in the background, a few every minute; I write here when it is done.`,
  ),
  /** The names shown on the card: "@a, @b, @c and 79 more". */
  names: say(
    (list: string, more: number) => (more > 0 ? `${list} و ${more} کەسی تر` : list),
    (list: string, more: number) => (more > 0 ? `${list} و${more} آخرين` : list),
    (list: string, more: number) => (more > 0 ? `${list} and ${more} more` : list),
  ),
  stale: words(
    "ئیتر ناکرێت: دوای دروستکردنی کارتەکە شتەکە گۆڕا. بپشکنە و دووبارە داوای بکە.",
    "لم يعد ذلك ممكناً: تغيّر الوضع بعد إنشاء البطاقة. تحقق واطلب من جديد.",
    "This can no longer be done: things changed after the card was made. Check and ask again.",
  ),
  /** The answer after Confirm: the batch is queued, not sent yet. */
  queued: say(
    (n: number) => `${n} کۆمێنت لە ڕیزدان و لە پاشخانەوە دەنێردرێن؛ هەر خولەکێک چەند دانەیەک. کە تەواو بوو لێرە دەتبینم.`,
    (n: number) => `${n} تعليقاً في الطابور وتُرسل في الخلفية، بضعة ردود كل دقيقة. سأخبرك هنا عند الانتهاء.`,
    (n: number) => `${n} comments are queued and go out in the background, a few every minute. I will write here when it is done.`,
  ),
  /** The same, for an AI app (/mcp): nothing is written back to it. */
  queuedMcp: (n: number) =>
    `${n} comments are queued and go out in the background, a few every minute. How they went is not reported back to this app: call list_comments in a few minutes to see which comments still have no reply (a private message that Meta refuses does not show there). If some cannot be sent, a notification goes to the devices where the owner switched Gituas notifications on.`,
  /** The queue table is not there (or the write failed): the part that fits in this request is sent now. */
  inline: say(
    (sent: number, left: number) => `${sent} کۆمێنت ئێستا نێردران${left ? `؛ ${left} ماوە و نەنێردران، دووبارە داوایان بکە.` : "."}`,
    (sent: number, left: number) => `أُرسل ${sent} تعليقاً الآن${left ? `؛ بقي ${left} لم تُرسل، اطلبها مرة أخرى.` : "."}`,
    (sent: number, left: number) => `${sent} comments were sent now${left ? `; ${left} were left unsent, ask again for them.` : "."}`,
  ),
  /** The closing message of the thread. */
  doneTitle: words("وەڵامدانەوەی کۆمێنتەکان تەواو بوو.", "انتهى الرد على التعليقات.", "The comment replies are done."),
  counts: say(
    (c: number, total: number, pub: number, priv: number, liked: number) =>
      `لە ${total} کۆمێنت، ${c} دانە وەڵام درانەوە${pub ? `؛ وەڵامی گشتی: ${pub}` : ""}${priv ? `، نامەی تایبەت: ${priv}` : ""}${liked ? `، لایک: ${liked}` : ""}.`,
    (c: number, total: number, pub: number, priv: number, liked: number) =>
      `من أصل ${total} تعليقاً تمت معالجة ${c}${pub ? `؛ ردود علنية: ${pub}` : ""}${priv ? `، رسائل خاصة: ${priv}` : ""}${liked ? `، إعجابات: ${liked}` : ""}.`,
    (c: number, total: number, pub: number, priv: number, liked: number) =>
      `Of ${total} comments, ${c} were answered${pub ? `; public replies: ${pub}` : ""}${priv ? `, private messages: ${priv}` : ""}${liked ? `, likes: ${liked}` : ""}.`,
  ),
  problems: say(
    (list: string) => `نەنێردران: ${list}.`,
    (list: string) => `لم تُرسل: ${list}.`,
    (list: string) => `Not sent: ${list}.`,
  ),
  allFailed: words("هیچیان نەنێردران.", "لم يُرسل أي منها.", "None of them could be sent."),
};

export interface BatchSummary {
  total: number;
  /** Comments that got at least one part. */
  answered: number;
  publicSent: number;
  privateSent: number;
  liked: number;
  /** Parts that did not go, by reason. */
  problems: Record<string, number>;
}

/** The one closing message of the thread: the counts and the main reasons, in the person's language. */
export function bulkMessage(summary: BatchSummary, lang: Lang): { text: string; blocks: [] } {
  const sent = summary.publicSent + summary.privateSent + summary.liked;
  const lines = [BULK.doneTitle[lang]];
  if (sent > 0) lines.push(BULK.counts[lang](summary.answered, summary.total, summary.publicSent, summary.privateSent, summary.liked));
  else lines.push(BULK.allFailed[lang]);
  const reasons = Object.entries(summary.problems)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([reason, n]) => `${n} (${reasonWord(reason, lang)})`);
  if (reasons.length) lines.push(BULK.problems[lang](reasons.join(lang === "en" ? ", " : "، ")));
  return { text: lines.join(" "), blocks: [] };
}
