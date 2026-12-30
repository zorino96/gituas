// Words for comments read further back: older posts, what was not read, and why. Nothing not read is ever called "none".
import type { Lang } from "./lang";

export interface CommentsMoreWords {
  showOlder: string;
  loading: string;
  olderFailed: string;
  /** Only the newest posts were read so far. */
  readSoFar: (posts: string) => string;
  noneWaitingRead: string;
  noneRead: string;
  /** Some comments could not be read, so "none" cannot be said. */
  notAllRead: string;
  unread: (platform: string, posts: string) => string;
  cut: string;
  followUpTo: (yourComment: string) => string;
  /** Under "Most commented posts". */
  fromNewest: (posts: string) => string;
  noneOnNewest: (posts: string) => string;
  problem: { slow: (platform: string) => string; expired: (platform: string) => string; refused: (platform: string) => string; failed: (platform: string) => string };
}

export const COMMENTS_MORE_WORDS: Record<Lang, CommentsMoreWords> = {
  ckb: {
    showOlder: "پۆستە کۆنترەکان بهێنە",
    loading: "دەهێنرێت…",
    olderFailed: "پۆستە کۆنترەکان نەهێنران. دووبارە هەوڵ بدە.",
    readSoFar: (posts) => `تا ئێستا ${posts} پۆستە نوێیەکەت خوێنراوەتەوە.`,
    noneWaitingRead: "لەو پۆستانەی خوێنراونەتەوە هیچ کۆمێنتێک چاوەڕێی وەڵام نییە.",
    noneRead: "لەو پۆستانەی خوێنراونەتەوە هیچ کۆمێنتێک نییە.",
    notAllRead: "هەموو کۆمێنتەکان نەخوێنرانەوە",
    unread: (platform, posts) => `${platform}: کۆمێنتی ${posts} پۆست نەخوێنرایەوە. دووبارە هەوڵ بدە.`,
    cut: "هەندێک پۆست کۆمێنتی زیاتریان هەیە لەوەی لێرە پیشان دراوە.",
    followUpTo: (yourComment) => `وەڵامدانەوە لەژێر وەڵامەکەت، لەسەر: ${yourComment}`,
    fromNewest: (posts) => `لە ${posts} پۆستە نوێیەکەت.`,
    noneOnNewest: (posts) => `هیچ کام لە ${posts} پۆستە نوێیەکەت کۆمێنتی نییە.`,
    problem: {
      slow: (platform) => `${platform} داوای کرد کەمێک لەسەرخۆ بین. چەند خولەکێکی تر دووبارە هەوڵ بدە.`,
      expired: (platform) => `پەیوەندی ${platform} بەسەرچووە. لە ڕێکخستنەکان دووبارە پەیوەستی بکەوە.`,
      refused: (platform) => `${platform} ڕێگەی نەدا. دووبارە پەیوەستی بکەوە و هەموو مۆڵەتەکان بدە.`,
      failed: (platform) => `${platform} وەڵامی نەدایەوە. دووبارە هەوڵ بدە.`,
    },
  },
  ar: {
    showOlder: "عرض المنشورات الأقدم",
    loading: "جارٍ الجلب…",
    olderFailed: "تعذّر جلب المنشورات الأقدم. حاول مرة أخرى.",
    readSoFar: (posts) => `قُرئ حتى الآن أحدث منشوراتك (${posts}).`,
    noneWaitingRead: "لا توجد تعليقات بانتظار الرد في المنشورات المقروءة.",
    noneRead: "لا توجد تعليقات في المنشورات المقروءة.",
    notAllRead: "لم تُقرأ كل التعليقات",
    unread: (platform, posts) => `${platform}: تعذّرت قراءة تعليقات ${posts} من المنشورات. حاول مرة أخرى.`,
    cut: "بعض المنشورات فيها تعليقات أكثر مما يظهر هنا.",
    followUpTo: (yourComment) => `متابعة تحت ردك على: ${yourComment}`,
    fromNewest: (posts) => `من أحدث منشوراتك (${posts}).`,
    noneOnNewest: (posts) => `لا يوجد أي تعليق على أحدث منشوراتك (${posts}).`,
    problem: {
      slow: (platform) => `طلب ${platform} التمهّل قليلاً. حاول مرة أخرى بعد بضع دقائق.`,
      expired: (platform) => `انتهى ربط ${platform}. أعد ربطه من الإعدادات.`,
      refused: (platform) => `لم يسمح ${platform} بذلك. أعد ربطه وامنح كل الأذونات.`,
      failed: (platform) => `لم يُجب ${platform}. حاول مرة أخرى.`,
    },
  },
  en: {
    showOlder: "Show older posts",
    loading: "Loading…",
    olderFailed: "The older posts could not be loaded. Try again.",
    readSoFar: (posts) => `Your newest ${posts} posts have been read so far.`,
    noneWaitingRead: "No comment is waiting on the posts read so far.",
    noneRead: "No comments on the posts read so far.",
    notAllRead: "Not all comments could be read",
    unread: (platform, posts) => `${platform}: the comments of ${posts} post(s) could not be read. Try again.`,
    cut: "Some posts have more comments than are shown here.",
    followUpTo: (yourComment) => `Follow-up under your reply to: ${yourComment}`,
    fromNewest: (posts) => `From your newest ${posts} posts.`,
    noneOnNewest: (posts) => `None of your newest ${posts} posts has a comment.`,
    problem: {
      slow: (platform) => `${platform} asked to slow down. Try again in a few minutes.`,
      expired: (platform) => `The ${platform} connection is no longer valid. Reconnect it in Settings.`,
      refused: (platform) => `${platform} did not allow it. Reconnect it and allow every permission.`,
      failed: (platform) => `${platform} did not answer. Try again.`,
    },
  },
};
