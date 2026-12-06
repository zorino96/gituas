// Words for the YouTube Short hint on the publish page and the result line. Kept out of ckb.ts / ar.ts / en.ts so this feature
// does not touch the shared dictionaries. Keys are identical in all three languages.
import type { Lang } from "./lang";

export const youtubeShortCkb = {
  willBeShort: "ئەم ڤیدیۆیە وەک YouTube Short بڵاودەکرێتەوە. تاگی #Shorts بۆ وەسفەکە زیاد دەکرێت.",
  notShort: "ئەم ڤیدیۆیە Short نییە. Short دەبێت ستوونی یان چوارگۆشە بێت و تا 3 خولەک بێت.",
  posted: "وەک YouTube Short بڵاوکرایەوە.",
};

export type YouTubeShortCopy = typeof youtubeShortCkb;

export const youtubeShortAr: YouTubeShortCopy = {
  willBeShort: "سيُنشر هذا الفيديو كـ YouTube Short. سيُضاف الوسم #Shorts إلى الوصف.",
  notShort: "هذا الفيديو ليس Short. يجب أن يكون الـ Short عموديًا أو مربعًا، ولا يتجاوز 3 دقائق.",
  posted: "تم نشره كـ YouTube Short.",
};

export const youtubeShortEn: YouTubeShortCopy = {
  willBeShort: "This video will be a YouTube Short. #Shorts is added to the description.",
  notShort: "This video is not a Short. A Short must be vertical or square and at most 3 minutes.",
  posted: "Published as a YouTube Short.",
};

export function youtubeShortCopy(lang: Lang): YouTubeShortCopy {
  return lang === "ar" ? youtubeShortAr : lang === "en" ? youtubeShortEn : youtubeShortCkb;
}
