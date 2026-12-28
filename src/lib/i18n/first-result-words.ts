// What a shop outside Iraq reads right after "turn my bot on": how to see the first answer for itself. Iraqi shops keep the old card
// (see src/lib/shop/bot-start.ts). The number of posts comes from the plan and the number of days from the shop, never typed here.

import type { Lang } from "./lang";

export interface FirstResultWords {
  /** The one thing to do now. A second account is needed: the Page's own comments are not answered. */
  test: (days: number) => string;
  see: string;
  /** The way to a new post when the age of the newest one is not known here. */
  firstPost: string;
  /** Said when it is known that no post is new enough, with `publish` as the button. */
  none: (days: number) => string;
  publish: string;
  cap: (posts: number) => string;
}

/** Arabic counts its own way: one day, two days, 3 to 10 of one form, 11 to 99 of another. */
function arDays(n: number): string {
  if (n === 1) return "يوم واحد";
  if (n === 2) return "يومين";
  const last = n % 100;
  if (last >= 3 && last <= 10) return `${n} أيام`;
  return last >= 11 ? `${n} يوماً` : `${n} يوم`;
}

const enDays = (n: number) => (n === 1 ? "day" : `${n} days`);

export const FIRST_RESULT_WORDS: Record<Lang, FirstResultWords> = {
  en: {
    test: (days) => `Test it now: from another account, comment "How much?" under a post from the last ${enDays(days)}.`,
    see: "See the answer in Comments",
    firstPost: "No post that recent? Publish one now",
    none: (days) => `You have no post from the last ${enDays(days)}. Publish one, then comment on it from another account.`,
    publish: "Publish a post now",
    cap: (posts) => `Free answers comments on your ${posts} newest posts.`,
  },
  ar: {
    test: (days) => `جرّبه الآن: من حساب آخر، علّق «بكم؟» تحت منشور من آخر ${arDays(days)}.`,
    see: "شاهد الرد في التعليقات",
    firstPost: "لا يوجد منشور حديث كهذا؟ انشر واحداً الآن",
    none: (days) => `ليس لديك منشور من آخر ${arDays(days)}. انشر واحداً، ثم علّق عليه من حساب آخر.`,
    publish: "انشر منشوراً الآن",
    cap: (posts) => `الباقة المجانية ترد على التعليقات في أحدث ${posts} منشورات لك.`,
  },
  ckb: {
    test: (days) => `ئێستا تاقی بکەرەوە: لە ئەکاونتێکی ترەوە لەژێر پۆستێکی ${days} ڕۆژی ڕابردوو بنووسە «بە چەندە؟».`,
    see: "وەڵامەکە لە کۆمێنتەکاندا ببینە",
    firstPost: "پۆستی وا نوێت نییە؟ ئێستا یەکێک بڵاوبکەرەوە",
    none: (days) => `لە ${days} ڕۆژی ڕابردوودا پۆستت نییە. یەکێک بڵاوبکەرەوە، پاشان لە ئەکاونتێکی ترەوە کۆمێنتی لەسەر بنووسە.`,
    publish: "ئێستا پۆستێک بڵاوبکەرەوە",
    cap: (posts) => `پلانی بەخۆڕایی وەڵامی کۆمێنتی ${posts} نوێترین پۆستت دەداتەوە.`,
  },
};
