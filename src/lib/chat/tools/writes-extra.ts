// post_youtube and post_tiktok: the two places /mcp's post_now reaches that the chat's own post tools did not. The work is the one /mcp does
// (src/lib/tools/publish-extra.ts), so a refusal, a limit and a coming-soon note read the same in both.
//
// YouTube is uploaded through the merchant Publish path. The title, who may watch and whether it is made for kids are decided by the AI model for
// the owner from what the video is (owner rule: the AI app decides), the owner confirms on the card, and while Google has not approved public
// uploads every upload is private (the card says so).
// TikTok is never posted from the server: TikTok's Content Posting rules need the person to check their own account's settings and press Post, so
// the result is a one-time personal link that carries the prepared post.

import { z } from "zod";
import { kuDateTime } from "@/app/app/format";
import { schedulePublishAction } from "@/app/app/publish/schedule-actions";
import { SCHEMAS } from "@/lib/assistant/tools";
import { linkChatJob } from "@/lib/chat/jobs";
import { ownerCorpus } from "@/lib/chat/guard";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { localToUtc } from "@/lib/merchant/schedule";
import { YT_CATEGORIES } from "@/lib/merchant/caption";
import { isSoon } from "@/lib/platform/coming-soon";
import { prepareTikTok, prepareYouTube, tiktokLink, uploadYouTube, type Who } from "@/lib/tools/publish-extra";
import { inZone } from "@/lib/time-zone";
import { currentZone } from "@/lib/zone-scope";
import { refuseBadTime } from "./writes-new";
import { defineWrite, ToolRefusal, type Card, type ChatAttachment, type ToolCtx, type WriteTool } from "../types";

const w = (ckb: string, ar: string, en: string): Record<Lang, string> => ({ ckb, ar, en });

const T = {
  ytWorking: w("ڤیدیۆکە بۆ یوتیوب ئامادە دەکەم…", "أجهّز الفيديو ليوتيوب…", "Preparing the YouTube upload…"),
  ytTitle: w("بارکردنی ڤیدیۆ بۆ یوتیوب", "رفع فيديو إلى يوتيوب", "Upload a video to YouTube"),
  ttWorking: w("پۆستی تیکتۆک ئامادە دەکەم…", "أجهّز منشور تيك توك…", "Preparing the TikTok post…"),
  ttTitle: w("ئامادەکردنی پۆستی تیکتۆک", "تجهيز منشور تيك توك", "Prepare a TikTok post"),
  platform: w("پلاتفۆرم", "المنصة", "Platform"),
  title: w("ناونیشان", "العنوان", "Title"),
  description: w("وەسف", "الوصف", "Description"),
  caption: w("نووسینی پۆست", "نص المنشور", "Caption"),
  file: w("فایل", "الملف", "File"),
  files: w("فایلەکان", "الملفات", "Files"),
  watch: w("کێ دەتوانێت ببینێت", "من يمكنه المشاهدة", "Who may watch"),
  kids: w("بۆ منداڵان دروستکراوە", "مخصص للأطفال", "Made for kids"),
  yes: w("بەڵێ", "نعم", "Yes"),
  no: w("نەخێر", "لا", "No"),
  note: w("تێبینی", "ملاحظة", "Note"),
  tags: w("تاگەکان", "الوسوم", "Tags"),
  category: w("پۆل", "الفئة", "Category"),
  language: w("زمانی ناونیشان و وەسف", "لغة العنوان والوصف", "Title and description language"),
  audioLanguage: w("زمانی دەنگی ڤیدیۆ", "لغة الصوت", "Spoken language"),
  paid: w("دانانی بەرهەمی پارەدراو", "ترويج مدفوع للمنتج", "Paid product placement"),
  music: w("مۆسیقای خۆکار", "موسيقى تلقائية", "Automatic music"),
  cover: w("وێنەی بەرگ (چرکە)", "صورة الغلاف (ثانية)", "Cover frame (seconds)"),
  public: w("هەمووان", "الجميع", "Everyone"),
  unlisted: w("هەرکەسێک لینکەکەی هەبێت", "كل من لديه الرابط", "Anyone with the link"),
  private: w("تەنها خۆم", "أنا فقط", "Only me"),
  ytDone: w("ڤیدیۆکە بۆ یوتیوب بارکرا", "تم رفع الفيديو إلى يوتيوب", "Uploaded to YouTube"),
  ytScheduleTitle: w("خشتەکردنی ڤیدیۆ بۆ یوتیوب", "جدولة فيديو على يوتيوب", "Schedule a video for YouTube"),
  ytShort: w("ئەمە Short دەبێت: #Shorts بۆ وەسفەکە زیاد کرا.", "سيكون هذا Short: أُضيف #Shorts إلى الوصف.", "It will be a YouTube Short: #Shorts was added to the description."),
  ytPrivate: w(
    "هەتا گووگڵ پێداچوونەوە بۆ گیتواس تەواو دەکات، هەموو بارکردنێک تایبەت (Private) دەمێنێتەوە.",
    "إلى أن تنهي جوجل مراجعة Gituas تبقى كل عمليات الرفع خاصة (Private).",
    "Until Google finishes reviewing Gituas, every upload stays Private.",
  ),
  ttNote: w(
    "هیچ شتێک بڵاو ناکرێتەوە: لینکێکی تایبەت وەردەگریت، لەوێ ڕێکخستنەکانی تیکتۆک دەپشکنیت و خۆت Post دەکەیت.",
    "لن يُنشر شيء: تحصل على رابط شخصي تراجع فيه إعدادات تيك توك وتضغط Post بنفسك.",
    "Nothing is posted: you get a personal link where you check TikTok's settings and press Post yourself.",
  ),
} as const;

const privacyWord = (p: string, lang: Lang): string => (p === "public" ? T.public[lang] : p === "unlisted" ? T.unlisted[lang] : T.private[lang]);

const who = (ctx: ToolCtx): Who => ({ tenantId: ctx.tenantId, userId: ctx.userId, role: ctx.role });
const refuse = (message: string): never => {
  throw new ToolRefusal(message);
};

/** The attached picture or video the model named ("a1"). Only files attached in this chat count. */
function attached(ctx: ToolCtx, id: string): ChatAttachment {
  const att = ctx.attachments.find((a) => a.id === id);
  if (!att || att.kind === "document") return refuse(`"${id}" is not a picture or video attached in this chat. Ask the owner to attach the file (the ids are in the attachment list).`);
  return att;
}

const youtubeSchema = z.object({
  video: z.string().trim().min(1).max(20),
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(4000).optional(),
  privacy: z.enum(["public", "unlisted", "private"]),
  madeForKids: z.boolean(),
  tags: z.array(z.string().trim().min(1).max(100)).max(40).optional(),
  category: z.enum(Object.keys(YT_CATEGORIES) as [keyof typeof YT_CATEGORIES, ...(keyof typeof YT_CATEGORIES)[]]).optional(),
  language: z.string().trim().min(2).max(20).optional(),
  audio_language: z.string().trim().min(2).max(20).optional(),
  paid_promotion: z.boolean().optional(),
  when: SCHEMAS.schedule_post.shape.when
    .describe("Only to upload it later: the time as YYYY-MM-DDTHH:mm on the workspace's own clock (Iraq's unless the owner chose another), from 10 minutes to 60 days from now. Left out, the video is uploaded at once.")
    .optional(),
});

/** The shared preparation for the card and the run (a refusal says what is missing in words for the model). */
async function youtubePrep(ctx: ToolCtx, args: z.output<typeof youtubeSchema>) {
  const media = attached(ctx, args.video);
  const prep = await prepareYouTube(
    {
      caption: args.description ?? "",
      youtube_title: args.title,
      youtube_privacy: args.privacy,
      youtube_made_for_kids: args.madeForKids,
      // Optional details (G-57, G-58): only what the model chose is passed on.
      ...(args.tags ? { youtube_tags: args.tags } : {}),
      ...(args.category ? { youtube_category: args.category } : {}),
      ...(args.language ? { youtube_language: args.language } : {}),
      ...(args.audio_language ? { youtube_audio_language: args.audio_language } : {}),
      ...(args.paid_promotion !== undefined ? { youtube_paid_promotion: args.paid_promotion } : {}),
    },
    who(ctx),
    media,
    ownerCorpus([args.title, args.description ?? ""]),
  );
  if (!prep.ok) return refuse(prep.sentence);
  return prep.prep;
}

export const post_youtube: WriteTool = defineWrite({
  name: "post_youtube",
  description:
    "Upload ONE attached video to the workspace's YouTube channel. video: the id of the attached video, for example \"a1\". title: at most 100 characters; write it yourself in the owner's words and language. description: optional text under the video. " +
    "privacy: public, unlisted or private (follow the owner's wish; while Google has not approved public uploads every upload is private and the answer says so). madeForKids: true only if the video is made for children; decide it yourself from what the video is. " +
    "Optional details, which you decide from what the video is and leave out when they do not matter: tags (search words, at most 500 characters in all), category (one of " + Object.keys(YT_CATEGORIES).join(", ") + "), language (the language of the title and description, a code such as ckb, ar or en), audio_language (the language spoken in the video), paid_promotion (true only if a sponsor paid for a product mention in the video; it is always sent, false when you leave it out). " +
    "when (optional): schedules the upload for that Baghdad wall-clock time, YYYY-MM-DDTHH:mm; use it when the owner wants the video to go out later. The upload is resumable: a large video is sent in parts and goes on after a dropped connection. With several channels the one the owner chose in the chat is used. A vertical or square video of at most 3 minutes becomes a YouTube Short. Without when it is uploaded at once: give the owner the link.",
  schema: youtubeSchema,
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  textFields: ["title", "description"],
  label: (lang) => T.ytWorking[lang],
  async card(ctx, args): Promise<Card> {
    if (args.when !== undefined) refuseBadTime(["YT"], args.when);
    const prep = await youtubePrep(ctx, args);
    const l = ctx.lang;
    const t = dict(l);
    return {
      title: (args.when === undefined ? T.ytTitle : T.ytScheduleTitle)[l],
      lines: [
        { label: T.platform[l], value: "YouTube" },
        ...(args.when === undefined ? [] : [{ label: inZone(t.assistant.fields.when, currentZone(), t), value: kuDateTime(localToUtc(args.when, currentZone()).toISOString(), t, currentZone()) }]),
        { label: T.title[l], value: prep.title },
        ...(prep.description ? [{ label: T.description[l], value: Array.from(prep.description).slice(0, 300).join("") }] : []),
        { label: T.watch[l], value: privacyWord(prep.privacy, l) },
        { label: T.kids[l], value: prep.madeForKids ? T.yes[l] : T.no[l] },
        ...(prep.tags?.length ? [{ label: T.tags[l], value: prep.tags.join(", ") }] : []),
        ...(prep.categoryId ? [{ label: T.category[l], value: Object.entries(YT_CATEGORIES).find(([, id]) => id === prep.categoryId)?.[0].replace(/_/g, " ") ?? prep.categoryId }] : []),
        ...(prep.defaultLanguage ? [{ label: T.language[l], value: prep.defaultLanguage }] : []),
        ...(prep.defaultAudioLanguage ? [{ label: T.audioLanguage[l], value: prep.defaultAudioLanguage }] : []),
        { label: T.paid[l], value: prep.paidPromotion ? T.yes[l] : T.no[l] },
        { label: T.file[l], value: prep.media.name || prep.media.id },
        ...(isSoon("youtube_public") ? [{ label: T.note[l], value: T.ytPrivate[l] }] : []),
      ],
    };
  },
  async execute(ctx, args) {
    const prep = await youtubePrep(ctx, args);
    const l = ctx.lang;
    // Another audience than the one asked for: the reason goes with the answer, not only onto the card.
    const why = prep.privacy !== prep.asked ? ` ${T.ytPrivate[l]}` : "";
    if (args.when !== undefined) {
      // Kept for later exactly as the Publish screen keeps it: the same checks, the same row, the same clock.
      const kept = await schedulePublishAction(
        {
          caption: prep.description,
          targets: ["YT"],
          media: { url: prep.media.url, pathname: prep.media.pathname, type: "VIDEO" },
          youtube: {
            title: prep.title,
            description: prep.description,
            privacy: prep.privacy,
            madeForKids: prep.madeForKids,
            ...(prep.tags ? { tags: prep.tags } : {}),
            ...(prep.categoryId ? { categoryId: prep.categoryId } : {}),
            ...(prep.defaultLanguage ? { defaultLanguage: prep.defaultLanguage } : {}),
            ...(prep.defaultAudioLanguage ? { defaultAudioLanguage: prep.defaultAudioLanguage } : {}),
            paidPromotion: prep.paidPromotion,
          },
          ...(prep.account ? { accounts: { YT: [prep.account] } } : {}),
        },
        args.when,
      );
      if (!kept.ok) return { ok: false, text: kept.error };
      await linkChatJob({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId, kind: "scheduled", jobId: kept.id, lang: l, dueAt: new Date(kept.runAt) });
      const t = dict(l);
      return {
        ok: true,
        text: `${inZone(t.assistant.done.scheduled(args.when.slice(0, 16).replace("T", " ")), currentZone(), t)}\nYouTube: ${privacyWord(prep.privacy, l)}.${why}`,
        data: { platform: "youtube", scheduled: { id: kept.id, runAt: kept.runAt }, privacy: prep.privacy },
      };
    }
    // Ends before this turn does, so the sentence about YouTube is the one that is read.
    const r = await uploadYouTube(who(ctx), prep, Math.max(10_000, Math.min(50_000, ctx.deadline - Date.now() - 2_000)));
    if (!r.ok) return { ok: false, text: r.sentence };
    const url = typeof r.data.url === "string" ? ` ${r.data.url}` : "";
    const short = r.data.short === true ? ` ${T.ytShort[l]}` : "";
    return { ok: true, text: `${T.ytDone[l]}: ${privacyWord(String(r.data.privacy), l)}.${url}${short}${why}`, data: r.data };
  },
});

const tiktokSchema = z.object({
  media: z.array(z.string().trim().min(1).max(20)).min(1).max(10),
  caption: z.string().trim().max(2200).optional(),
  auto_add_music: z.boolean().optional(),
  cover_ms: z.number().int().min(0).max(36_000_000).optional(),
});

async function tiktokPrep(ctx: ToolCtx, args: z.output<typeof tiktokSchema>) {
  const files = args.media.map((id) => attached(ctx, id));
  if (files.length > 1 && files.some((f) => f.kind !== "image")) refuse("A TikTok photo post takes pictures only (2 to 10 JPEG pictures). A video goes alone.");
  const prep = await prepareTikTok(
    { caption: args.caption ?? "", ...(args.auto_add_music !== undefined ? { auto_add_music: args.auto_add_music } : {}), ...(args.cover_ms !== undefined ? { cover_ms: args.cover_ms } : {}) },
    who(ctx),
    files[0],
    ownerCorpus([args.caption ?? ""]),
    undefined,
    files.length > 1 ? files : undefined,
  );
  if (!prep.ok) return refuse(prep.sentence);
  return prep.prep;
}

export const post_tiktok: WriteTool = defineWrite({
  name: "post_tiktok",
  description:
    "Prepare a TikTok post and give the owner a one-time personal link to finish it. media: the ids of the attached files, for example [\"a1\"]: ONE video, or 2 to 10 JPEG pictures for a photo post. caption: the post text (up to 2200 characters). " +
    "Optional: auto_add_music (photo posts only; true lets TikTok add recommended music, which the person can change in TikTok; the page shows the choice; left out = no music) and cover_ms (a video only: the frame to use as the cover, in milliseconds from the start). " +
    "Nothing is posted by this tool itself: TikTok's rules need the owner to check their account's settings (who can see it, comments, duet, stitch, branded content) and press Post themselves on that Gituas page, and Gituas then sends the post to TikTok (the link works once and expires in about 15 minutes). Give the owner the link exactly as returned and tell them to open it and press Post. " +
    "This is how TikTok is posted from here: never tell the owner that TikTok cannot be posted or is not supported, and never offer a TikTok upload through any other tool. Scheduling a TikTok post is coming soon: the owner can open the link at the time they want.",
  schema: tiktokSchema,
  kinds: ["shop"],
  permission: "publish",
  // Nothing goes public from here: the link only carries the prepared post to the owner.
  risk: "low",
  textFields: ["caption"],
  label: (lang) => T.ttWorking[lang],
  async card(ctx, args): Promise<Card> {
    const prep = await tiktokPrep(ctx, args);
    const l = ctx.lang;
    return {
      title: T.ttTitle[l],
      lines: [
        { label: T.platform[l], value: "TikTok" },
        ...(prep.caption ? [{ label: T.caption[l], value: Array.from(prep.caption).slice(0, 300).join("") }] : []),
        { label: T.files[l], value: String(prep.items?.length ?? 1) },
        ...(prep.autoAddMusic !== undefined ? [{ label: T.music[l], value: prep.autoAddMusic ? T.yes[l] : T.no[l] }] : []),
        ...(prep.coverMs !== undefined ? [{ label: T.cover[l], value: String(prep.coverMs / 1000) }] : []),
        { label: T.note[l], value: T.ttNote[l] },
      ],
    };
  },
  async execute(ctx, args) {
    const prep = await tiktokPrep(ctx, args);
    const made = await tiktokLink(who(ctx), prep);
    if (!made.ok) return { ok: false, text: made.sentence };
    return {
      ok: true,
      text: `${T.ttNote[ctx.lang]} ${made.link}`,
      data: { platform: "tiktok", posted: false, link: made.link, expiresInMinutes: made.minutes, ...(prep.autoAddMusic !== undefined ? { auto_add_music: prep.autoAddMusic } : {}), ...(prep.coverMs !== undefined ? { cover_ms: prep.coverMs } : {}) },
    };
  },
});

export const EXTRA_WRITE_TOOLS: WriteTool[] = [post_youtube, post_tiktok];
