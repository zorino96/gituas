// Why a post did not go out and what to do, plus the few words the screens need to show it (src/lib/merchant/post-reason.ts).
// `p` is the platform's name in the same language. Shown as they are: never passed through friendlyError().
import type { Lang } from "./lang";

export interface PostsWords {
  platform: string;
  reconnect: (p: string) => string;
  shape: (p: string) => string;
  limit: (p: string) => string;
  busy: (p: string) => string;
  maybe: (p: string) => string;
  file: (p: string) => string;
  refused: (p: string, said: string) => string;
  silent: (p: string) => string;
  /** The Telegram bot may not post in the channel, or is not connected. */
  tgBot: string;
  /** The badge of a scheduled post that is out on one platform and not on another. */
  partly: string;
  /** How a video Instagram gave up on later is named in the list: its words are not kept. */
  lateVideo: string;
  pushTitle: string;
  autoNotPosted: string;
  autoSkipped: (date: string, why: "noProducts" | "noPhoto" | "noStock" | "recent") => string;
}

export const POSTS_WORDS: Record<Lang, PostsWords> = {
  ckb: {
    platform: "پلاتفۆرمەکە",
    reconnect: (p) => `${p} ئیتر ڕێگە نادات گیتواس پۆست بکات. لە ڕێکخستنەکان دووبارە بیبەستەوە و هەموو مۆڵەتەکانی بدە، پاشان دووبارە بڵاوی بکەرەوە.`,
    shape: (p) => `${p} شێوەی وێنەکەی قبووڵ نەکرد (زۆر پان یان زۆر بەرز). وێنەیەکی چوارگۆشە یان ٤:٥ دابنێ و دووبارە بڵاوی بکەرەوە.`,
    limit: (p) => `${p} گەیشتووەتە زۆرترین ژمارەی پۆست کە ئێستا ڕێگەی پێ دەدات. دوای چەند کاتژمێرێک دووبارە هەوڵ بدەرەوە.`,
    busy: (p) => `${p} ئامادە نەبوو و هیچ شتێک لەوێ بڵاو نەبووەوە. دوای چەند خولەکێک دووبارە بڵاوی بکەرەوە.`,
    maybe: (p) => `${p} پشتڕاستی نەکردەوە، بۆیە لەوانەیە پۆستەکە بڵاو بووبێتەوە. پێش ئەوەی دووبارە بڵاوی بکەیتەوە، سەیری ${p} بکە.`,
    file: (p) => `${p} نەیتوانی فایلەکە وەربگرێت. وێنەکە بە JPG یان ڤیدیۆکە بە MP4 دووبارە بار بکە و بڵاوی بکەرەوە.`,
    refused: (p, said) => `${p} پۆستەکەی ڕەت کردەوە. هۆکارەکەی: «${said}». پۆستەکە بگۆڕە و دووبارە بڵاوی بکەرەوە.`,
    silent: (p) => `${p} پۆستەکەی ڕەت کردەوە و هۆکاری نەدا. هەژمارەکە لە ڕێکخستنەکان بپشکنە و دووبارە هەوڵ بدەرەوە.`,
    tgBot: "بۆتی تێلێگرام ناتوانێت لەوێ بڵاو بکاتەوە. بۆتەکە وەک ئەدمین بۆ کەناڵەکە زیاد بکە و مافی بڵاوکردنەوەی پێ بدە، یان لە لاپەڕەی تێلێگرام دووبارە بیبەستەوە، پاشان دووبارە بڵاوی بکەرەوە.",
    partly: "بەشێکی بڵاو بووەوە",
    lateVideo: "ڤیدیۆی ئینستاگرام",
    pushTitle: "پۆستێک بڵاو نەبووەوە",
    autoNotPosted: "دوایین پۆستی ئۆتۆماتیکی لێرە بڵاو نەبووەوە:",
    autoSkipped: (date, why) =>
      `لە ${date} هیچ پۆستێکی ئۆتۆماتیکی دروست نەکرا: ${
        why === "noProducts"
          ? "هیچ کاڵایەکی چالاکت نییە. کاڵایەک زیاد بکە."
          : why === "noPhoto"
            ? "هیچ کاڵایەک وێنەی JPG ی خۆی نییە. وێنە بۆ کاڵایەک زیاد بکە."
            : why === "noStock"
              ? "هەموو کاڵا وێنەدارەکان لە کۆگادا نەماون."
              : "هەموو کاڵاکان لە ٧ ڕۆژی ڕابردوودا بڵاو کراونەتەوە. کاڵای نوێ زیاد بکە."
      }`,
  },
  ar: {
    platform: "المنصة",
    reconnect: (p) => `لم تعد ${p} تسمح لـ Gituas بالنشر. أعد ربطها من الإعدادات ووافق على كل الأذونات، ثم انشر من جديد.`,
    shape: (p) => `لم تقبل ${p} أبعاد الصورة (عريضة جداً أو طويلة جداً). استخدم صورة مربعة أو بنسبة 4:5 ثم انشر من جديد.`,
    limit: (p) => `بلغت ${p} الحد الأقصى للمنشورات المسموح به حالياً. حاول بعد بضع ساعات.`,
    busy: (p) => `لم تكن ${p} جاهزة ولم يُنشر فيها شيء. انشر من جديد بعد بضع دقائق.`,
    maybe: (p) => `لم تؤكد ${p} النشر، وقد يكون المنشور قد نُشر فعلاً. تحقق من ${p} قبل أن تنشره مرة أخرى.`,
    file: (p) => `لم تستطع ${p} استلام الملف. ارفع الصورة بصيغة JPG أو الفيديو بصيغة MP4 من جديد ثم انشر.`,
    refused: (p, said) => `رفضت ${p} المنشور. السبب: «${said}». عدّل المنشور ثم انشره من جديد.`,
    silent: (p) => `رفضت ${p} المنشور دون ذكر السبب. تحقق من الحساب في الإعدادات ثم حاول من جديد.`,
    tgBot: "لا يستطيع بوت تيليغرام النشر هناك. اجعل البوت مشرفاً في القناة مع صلاحية النشر، أو أعد ربطه من صفحة تيليغرام، ثم انشر من جديد.",
    partly: "نُشر جزئياً",
    lateVideo: "فيديو إنستغرام",
    pushTitle: "لم يُنشر أحد المنشورات",
    autoNotPosted: "لم يُنشر آخر منشور تلقائي هنا:",
    autoSkipped: (date, why) =>
      `لم يُصنع منشور تلقائي بتاريخ ${date}: ${
        why === "noProducts"
          ? "ليس لديك أي منتج مفعّل. أضف منتجاً."
          : why === "noPhoto"
            ? "لا يوجد منتج له صورة JPG خاصة به. أضف صورة لمنتج."
            : why === "noStock"
              ? "كل المنتجات التي لها صور نفدت من المخزون."
              : "كل المنتجات نُشرت خلال الأيام السبعة الماضية. أضف منتجات جديدة."
      }`,
  },
  en: {
    platform: "The platform",
    reconnect: (p) => `${p} no longer lets Gituas post. Connect it again in Settings and allow every permission, then publish again.`,
    shape: (p) => `${p} did not accept the shape of the picture (too wide or too tall). Use a square or 4:5 picture and publish again.`,
    limit: (p) => `${p} has reached the number of posts it allows for now. Try again in a few hours.`,
    busy: (p) => `${p} was not ready, and nothing was posted there. Publish it again in a few minutes.`,
    maybe: (p) => `${p} did not confirm, so the post may be out after all. Look on ${p} before you publish it again.`,
    file: (p) => `${p} could not take the file. Upload the picture as JPG or the video as MP4 again, then publish.`,
    refused: (p, said) => `${p} refused the post. Its reason: “${said}”. Change the post and publish again.`,
    silent: (p) => `${p} refused the post and gave no reason. Check the account in Settings and try again.`,
    tgBot: "The Telegram bot cannot post there. Make the bot an admin of the channel with the right to post, or connect it again on the Telegram page, then publish again.",
    partly: "Partly posted",
    lateVideo: "Instagram video",
    pushTitle: "A post did not go out",
    autoNotPosted: "The last automatic post did not go out here:",
    autoSkipped: (date, why) =>
      `No automatic post was made on ${date}: ${
        why === "noProducts"
          ? "you have no active product. Add a product."
          : why === "noPhoto"
            ? "no product has a JPG photo of its own. Add a photo to a product."
            : why === "noStock"
              ? "every product with a photo is out of stock."
              : "every product was already posted in the last 7 days. Add new products."
      }`,
  },
};
