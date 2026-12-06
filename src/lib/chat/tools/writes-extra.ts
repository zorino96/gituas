// post_youtube and post_tiktok: the two places /mcp's post_now reaches that the chat's own post tools did not. The work is the one /mcp does
// (src/lib/tools/publish-extra.ts), so a refusal, a limit and a coming-soon note read the same in both.
//
// YouTube is uploaded through the merchant Publish path. The title, who may watch and whether it is made for kids are decided by the AI model for
// the owner from what the video is (owner rule: the AI app decides), the owner confirms on the card, and while Google has not approved public
// uploads every upload is private (the card says so).
// TikTok is never posted from the server: TikTok's Content Posting rules need the person to check their own account's settings and press Post, so
// the result is a one-time personal link that carries the prepared post.

import { z } from "zod";
import { ownerCorpus } from "@/lib/chat/guard";
import type { Lang } from "@/lib/i18n/lang";
import { isSoon } from "@/lib/platform/coming-soon";
import { prepareTikTok, prepareYouTube, tiktokLink, uploadYouTube, type Who } from "@/lib/tools/publish-extra";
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
  public: w("هەمووان", "الجميع", "Everyone"),
  unlisted: w("هەرکەسێک لینکەکەی هەبێت", "كل من لديه الرابط", "Anyone with the link"),
  private: w("تەنها خۆم", "أنا فقط", "Only me"),
  ytDone: w("ڤیدیۆکە بۆ یوتیوب بارکرا", "تم رفع الفيديو إلى يوتيوب", "Uploaded to YouTube"),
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
});

/** The shared preparation for the card and the run (a refusal says what is missing in words for the model). */
async function youtubePrep(ctx: ToolCtx, args: z.output<typeof youtubeSchema>) {
  const media = attached(ctx, args.video);
  const prep = await prepareYouTube(
    { caption: args.description ?? "", youtube_title: args.title, youtube_privacy: args.privacy, youtube_made_for_kids: args.madeForKids },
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
    "privacy: public, unlisted or private (follow the owner's wish; while Google has not approved public uploads every upload is private and the card says so). madeForKids: true only if the video is made for children; decide it yourself from what the video is. " +
    "With several channels the one the owner chose in the chat is used. A vertical or square video of at most 3 minutes becomes a YouTube Short. The owner confirms on a card first.",
  schema: youtubeSchema,
  kinds: ["shop"],
  permission: "publish",
  risk: "public",
  textFields: ["title", "description"],
  label: (lang) => T.ytWorking[lang],
  async card(ctx, args): Promise<Card> {
    const prep = await youtubePrep(ctx, args);
    const l = ctx.lang;
    return {
      title: T.ytTitle[l],
      lines: [
        { label: T.platform[l], value: "YouTube" },
        { label: T.title[l], value: prep.title },
        ...(prep.description ? [{ label: T.description[l], value: Array.from(prep.description).slice(0, 300).join("") }] : []),
        { label: T.watch[l], value: privacyWord(prep.privacy, l) },
        { label: T.kids[l], value: prep.madeForKids ? T.yes[l] : T.no[l] },
        { label: T.file[l], value: prep.media.name || prep.media.id },
        ...(isSoon("youtube_public") ? [{ label: T.note[l], value: T.ytPrivate[l] }] : []),
      ],
    };
  },
  async execute(ctx, args) {
    const prep = await youtubePrep(ctx, args);
    const r = await uploadYouTube(who(ctx), prep);
    if (!r.ok) return { ok: false, text: r.sentence };
    const l = ctx.lang;
    const url = typeof r.data.url === "string" ? ` ${r.data.url}` : "";
    const short = r.data.short === true ? ` ${T.ytShort[l]}` : "";
    return { ok: true, text: `${T.ytDone[l]}: ${privacyWord(String(r.data.privacy), l)}.${url}${short}`, data: r.data };
  },
});

const tiktokSchema = z.object({
  media: z.array(z.string().trim().min(1).max(20)).min(1).max(10),
  caption: z.string().trim().max(2200).optional(),
});

async function tiktokPrep(ctx: ToolCtx, args: z.output<typeof tiktokSchema>) {
  const files = args.media.map((id) => attached(ctx, id));
  if (files.length > 1 && files.some((f) => f.kind !== "image")) refuse("A TikTok photo post takes pictures only (2 to 10 JPEG pictures). A video goes alone.");
  const prep = await prepareTikTok({ caption: args.caption ?? "" }, who(ctx), files[0], ownerCorpus([args.caption ?? ""]), undefined, files.length > 1 ? files : undefined);
  if (!prep.ok) return refuse(prep.sentence);
  return prep.prep;
}

export const post_tiktok: WriteTool = defineWrite({
  name: "post_tiktok",
  description:
    "Prepare a TikTok post and give the owner a one-time personal link to finish it. media: the ids of the attached files, for example [\"a1\"]: ONE video, or 2 to 10 JPEG pictures for a photo post. caption: the post text (up to 2200 characters). " +
    "Nothing is posted by this tool: TikTok's rules need the owner to check their account's settings and press Post themselves on that page (the link works once and expires in about 15 minutes). Give the owner the link exactly as returned.",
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
      data: { platform: "tiktok", posted: false, link: made.link, expiresInMinutes: made.minutes },
    };
  },
});

export const EXTRA_WRITE_TOOLS: WriteTool[] = [post_youtube, post_tiktok];
