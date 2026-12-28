// What a shop outside Iraq reads right after "turn my bot on": how to see the first answer for itself. Iraqi shops keep the old card
// (see src/lib/shop/bot-start.ts). The number of posts comes from the plan, never typed here.

import type { Lang } from "./lang";

export interface FirstResultWords {
  /** The one thing to do now. A second account is needed: the Page's own comments are not answered. */
  test: string;
  see: string;
  firstPost: string;
  cap: (posts: number) => string;
}

export const FIRST_RESULT_WORDS: Record<Lang, FirstResultWords> = {
  en: {
    test: "Test it now: from another account, comment \"How much?\" under your newest post.",
    see: "See the answer in Comments",
    firstPost: "No post yet? Write my first post",
    cap: (posts) => `Free answers comments on your ${posts} newest posts.`,
  },
  ar: {
    test: "جرّبه الآن: من حساب آخر، علّق «بكم؟» تحت أحدث منشور لك.",
    see: "شاهد الرد في التعليقات",
    firstPost: "لا يوجد منشور بعد؟ اكتب منشوري الأول",
    cap: (posts) => `الباقة المجانية ترد على التعليقات في أحدث ${posts} منشورات لك.`,
  },
  ckb: {
    test: "ئێستا تاقی بکەرەوە: لە ئەکاونتێکی ترەوە لەژێر نوێترین پۆستت بنووسە «بە چەندە؟».",
    see: "وەڵامەکە لە کۆمێنتەکاندا ببینە",
    firstPost: "هێشتا پۆستت نییە؟ یەکەم پۆستم بۆ بنووسە",
    cap: (posts) => `پلانی بەخۆڕایی وەڵامی کۆمێنتی ${posts} نوێترین پۆستت دەداتەوە.`,
  },
};
