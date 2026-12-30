// The words of the sign-in and connect repairs: why a connect was refused, what was not allowed or not switched on, an account
// that moved to another workspace, a plan that already holds what is being bought, and the Facebook Page chooser's limit.

import type { Lang } from "./lang";

/** What a connected account cannot do because its permission was left off. */
export type MissingFeature = "messages" | "comments" | "publish";

export interface EntryWords {
  /** Sentences for the ?error= codes a connect comes back with. */
  errors: Record<"youtube_no_channel" | "youtube_permission" | "youtube_failed", string>;
  feature: Record<MissingFeature, string>;
  listSep: string;
  notAllowed(features: string): string;
  notSubscribed: string;
  movedAway: string;
  movedHere: string;
  otherAdAccounts(n: number): string;
  reconnect: string;
  expired: string;
  pushMovedTitle: string;
  pushMovedBody(name: string): string;
  mcpIncluded(plan: string, date: string): string;
  pageLimit(cap: number, connected: number, more: number): string;
  pageOver(cap: number): string;
  chooseAgain: string;
  returnsByItself(app: string): string;
}

export const ENTRY_WORDS: Record<Lang, EntryWords> = {
  en: {
    errors: {
      youtube_no_channel: "This Google account has no YouTube channel, so nothing was connected. Connect again and choose the Google account that owns the channel.",
      youtube_permission: "YouTube was not connected: a permission was left unticked. Connect again and tick every box in Google's window.",
      youtube_failed: "YouTube did not answer, so nothing was connected. Please try again in a moment.",
    },
    feature: { messages: "messages", comments: "comments", publish: "posting" },
    listSep: ", ",
    notAllowed: (f) => `Connected, but not allowed: ${f}. Connect again and keep every switch on.`,
    notSubscribed: "Connected, but Meta did not switch on notifications, so comments and messages do not arrive yet. Connect again.",
    movedAway: "This account was connected in another Gituas workspace, so replies here have stopped. Connect it again here to take it back.",
    movedHere: "This account was connected in another Gituas workspace before. It now works here, and replies there have stopped.",
    otherAdAccounts: (n) => `TikTok listed ${n} more ad account(s). Gituas uses this one. To use another, connect again and allow only that one in TikTok's window.`,
    reconnect: "Connect again",
    expired: "Expired",
    pushMovedTitle: "An account moved to another workspace",
    pushMovedBody: (name) => `${name} was connected in another Gituas workspace. Replies here have stopped.`,
    mcpIncluded: (plan, date) => `Your ${plan} plan already includes MCP Unlimited until ${date}. You do not need to pay for it.`,
    pageLimit: (cap, connected, more) => `Your plan allows ${cap} Facebook Page(s). ${connected} already connected: you can add ${more} more.`,
    pageOver: (cap) => `Your plan allows ${cap} Facebook Page(s), so nothing was connected. Untick some and try again.`,
    chooseAgain: "Connect Facebook again",
    returnsByItself: (app) => `When your first account is connected you go straight back to ${app}. You can connect more later.`,
  },
  ar: {
    errors: {
      youtube_no_channel: "حساب Google هذا لا يملك قناة على YouTube، لذلك لم يتم ربط أي شيء. أعد الربط واختر حساب Google الذي يملك القناة.",
      youtube_permission: "لم يتم ربط YouTube: تركت إحدى الصلاحيات دون تحديد. أعد الربط وحدد كل المربعات في نافذة Google.",
      youtube_failed: "لم يرد YouTube، لذلك لم يتم ربط أي شيء. حاول مرة أخرى بعد قليل.",
    },
    feature: { messages: "الرسائل", comments: "التعليقات", publish: "النشر" },
    listSep: "، ",
    notAllowed: (f) => `تم الربط، لكن لم يُسمح بما يلي: ${f}. أعد الربط واترك كل الخيارات مفعّلة.`,
    notSubscribed: "تم الربط، لكن Meta لم تفعّل الإشعارات، لذلك لا تصل التعليقات والرسائل بعد. أعد الربط.",
    movedAway: "تم ربط هذا الحساب في مساحة عمل أخرى على Gituas، فتوقفت الردود هنا. أعد ربطه هنا لاستعادته.",
    movedHere: "كان هذا الحساب مربوطاً في مساحة عمل أخرى على Gituas. صار يعمل هنا الآن، وتوقفت الردود هناك.",
    otherAdAccounts: (n) => `عرض TikTok حسابات إعلانية أخرى (${n}). يستخدم Gituas هذا الحساب. لاستخدام غيره أعد الربط واسمح بذلك الحساب وحده في نافذة TikTok.`,
    reconnect: "أعد الربط",
    expired: "انتهت الصلاحية",
    pushMovedTitle: "انتقل حساب إلى مساحة عمل أخرى",
    pushMovedBody: (name) => `تم ربط ${name} في مساحة عمل أخرى على Gituas. توقفت الردود هنا.`,
    mcpIncluded: (plan, date) => `خطتك ${plan} تشمل MCP Unlimited حتى ${date}. لا تحتاج إلى الدفع مقابله.`,
    pageLimit: (cap, connected, more) => `خطتك تسمح بعدد ${cap} من صفحات Facebook. المربوط الآن ${connected}، ويمكنك إضافة ${more}.`,
    pageOver: (cap) => `خطتك تسمح بعدد ${cap} من صفحات Facebook، لذلك لم يتم ربط أي شيء. ألغِ تحديد بعضها وحاول مرة أخرى.`,
    chooseAgain: "اربط Facebook من جديد",
    returnsByItself: (app) => `عند ربط أول حساب تعود مباشرة إلى ${app}. يمكنك ربط المزيد لاحقاً.`,
  },
  ckb: {
    errors: {
      youtube_no_channel: "ئەم هەژمارەی Google کەناڵی YouTube ی نییە، بۆیە هیچ شتێک نەبەسترایەوە. دووبارە بیبەستەرەوە و ئەو هەژمارەی Google هەڵبژێرە کە کەناڵەکەی هەیە.",
      youtube_permission: "YouTube نەبەسترایەوە: یەکێک لە مۆڵەتەکان نیشانە نەکرابوو. دووبارە بیبەستەرەوە و هەموو خانەکانی پەنجەرەی Google نیشانە بکە.",
      youtube_failed: "YouTube وەڵامی نەدایەوە، بۆیە هیچ شتێک نەبەسترایەوە. تکایە کەمێکی تر دووبارە هەوڵ بدەرەوە.",
    },
    feature: { messages: "نامەکان", comments: "کۆمێنتەکان", publish: "بڵاوکردنەوە" },
    listSep: "، ",
    notAllowed: (f) => `بەسترایەوە، بەڵام ڕێگە نەدراوە بە: ${f}. دووبارە بیبەستەرەوە و هەموو هەڵبژاردنەکان بە کراوەیی بهێڵەوە.`,
    notSubscribed: "بەسترایەوە، بەڵام Meta ئاگادارکردنەوەکانی نەکردەوە، بۆیە هێشتا کۆمێنت و نامە ناگەن. دووبارە بیبەستەرەوە.",
    movedAway: "ئەم هەژمارە لە شوێنکارێکی تری Gituas بەسترایەوە، بۆیە وەڵامدانەوە لێرە وەستاوە. بۆ گەڕاندنەوەی، دووبارە لێرە بیبەستەرەوە.",
    movedHere: "ئەم هەژمارە پێشتر لە شوێنکارێکی تری Gituas بەسترابووەوە. ئێستا لێرە کار دەکات و وەڵامدانەوە لەوێ وەستاوە.",
    otherAdAccounts: (n) => `TikTok ${n} هەژماری ڕیکلامی تریشی نیشاندا. Gituas ئەمەیان بەکاردەهێنێت. بۆ یەکێکی تر، دووبارە بیبەستەرەوە و لە پەنجەرەی TikTok تەنها ئەوە ڕێگە پێبدە.`,
    reconnect: "دووبارە بیبەستەرەوە",
    expired: "بەسەرچووە",
    pushMovedTitle: "هەژمارێک گواسترایەوە بۆ شوێنکارێکی تر",
    pushMovedBody: (name) => `${name} لە شوێنکارێکی تری Gituas بەسترایەوە. وەڵامدانەوە لێرە وەستاوە.`,
    mcpIncluded: (plan, date) => `پلانی ${plan} ـەکەت تا ${date} خۆی MCP Unlimited ی تێدایە. پێویست ناکات پارەی بۆ بدەیت.`,
    pageLimit: (cap, connected, more) => `پلانەکەت ڕێگە بە ${cap} پەیجی Facebook دەدات. ${connected} بەستراوەتەوە، دەتوانیت ${more} ی تر زیاد بکەیت.`,
    pageOver: (cap) => `پلانەکەت ڕێگە بە ${cap} پەیجی Facebook دەدات، بۆیە هیچ نەبەسترایەوە. نیشانەی هەندێکیان لابە و دووبارە هەوڵ بدەرەوە.`,
    chooseAgain: "دووبارە Facebook ببەستەرەوە",
    returnsByItself: (app) => `کە یەکەم هەژمارت بەسترایەوە، ڕاستەوخۆ دەگەڕێیتەوە بۆ ${app}. دواتر دەتوانیت زیاتر ببەستیتەوە.`,
  },
};
