// The chat's video editor (edit_video): what an edit is, what it may ask for, and how the card words it.
// Shared by the chat tool, the queue and the tests. The picture of the work is in adfilm/edit-plan.mjs (the pure ffmpeg builders, run on the
// GitHub runner) and adfilm/edit.mjs (the worker): this file only checks and words what the owner asked.

import type { CardLine } from "@/lib/chat/types";
import type { Lang } from "@/lib/i18n/lang";

/** What one edit may take. The runner checks the real numbers again after it has looked at the files (ffprobe). */
export const EDIT_LIMITS = {
  /** Pieces in the final video (the same file may be used more than once: cutting the middle out of one clip is two pieces). */
  pieces: 12,
  /** Different files. */
  files: 6,
  /** The seconds of the finished video. */
  outputSeconds: 300,
  /** A file the owner uploaded is at most this big (the chat accepts 40 MB; this is the runner's own cap). */
  fileBytes: 45 * 1024 * 1024,
  /** Edits waiting or running per workspace. */
  openPerWorkspace: 2,
} as const;

export type EditShape = "vertical" | "square" | "wide";
export type EditCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type EditMusic = "ambient" | "lofi" | "drive";

/** What the model passes (the chat tool's arguments, see SCHEMAS.edit_video in src/lib/assistant/tools.ts). */
export interface EditArgs {
  clips: { id: string; from?: number; to?: number }[];
  shape?: EditShape;
  fit?: "crop" | "blur";
  speed?: number;
  mute?: boolean;
  music?: EditMusic;
  text: { text: string; at: "top" | "middle" | "bottom"; from?: number; to?: number }[];
  logo?: EditCorner;
  logoFile?: string;
  subtitles?: boolean;
  translateTo?: "ckb" | "ar" | "en";
}

/** What is stored in VideoEdit.spec and handed to the runner: addresses instead of attachment ids. No secret. */
export interface EditSpec {
  clips: { url: string; from?: number; to?: number }[];
  shape?: EditShape;
  fit?: "crop" | "blur";
  speed?: number;
  mute?: boolean;
  music?: EditMusic;
  text: { text: string; at: "top" | "middle" | "bottom"; from?: number; to?: number }[];
  logo?: { corner: EditCorner; url: string };
  subtitles?: boolean;
  translateTo?: "ckb" | "ar" | "en";
}

/** Whether the edit does anything at all (an empty request is a mistake, not a video). */
export function editDoesSomething(a: EditArgs): boolean {
  const first = a.clips[0];
  return (
    a.clips.length > 1 ||
    first?.from !== undefined ||
    first?.to !== undefined ||
    !!a.shape ||
    (a.speed !== undefined && a.speed !== 1) ||
    !!a.mute ||
    !!a.music ||
    a.text.length > 0 ||
    !!a.logo ||
    !!a.subtitles
  );
}

/** A problem with the arguments themselves, worded for the model (never for the owner), or null. */
export function editProblem(a: EditArgs): string | null {
  const files = new Set(a.clips.map((c) => c.id));
  if (files.size > EDIT_LIMITS.files) return `An edit uses at most ${EDIT_LIMITS.files} different videos. Offer to do the first ${EDIT_LIMITS.files} now and the rest in a second edit.`;
  if (a.clips.length > EDIT_LIMITS.pieces) return `An edit has at most ${EDIT_LIMITS.pieces} pieces. Offer to do it in two edits.`;
  for (const c of a.clips) {
    if (c.from !== undefined && c.to !== undefined && c.to <= c.from) return `A piece ends before it starts (${c.id}: from ${c.from} to ${c.to}). Correct the seconds from what the owner said.`;
  }
  for (const t of a.text) {
    if (t.from !== undefined && t.to !== undefined && t.to <= t.from) return `A text ends before it starts ("${t.text.slice(0, 30)}"). Correct the seconds.`;
  }
  if (a.logo && a.logoFile && a.logoFile.length === 0) return "logoFile is empty.";
  return null;
}

/** 83 -> "1:23", 5 -> "0:05". */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const W = (ckb: string, ar: string, en: string) => ({ ckb, ar, en }) as Record<Lang, string>;

const WORDS = {
  videos: W("ڤیدیۆکان", "الفيديوهات", "Videos"),
  piece: W("بەش", "المقطع", "Part"),
  whole: W("هەموو ڤیدیۆکە", "الفيديو كاملاً", "the whole video"),
  to: W("بۆ", "إلى", "to"),
  fromStart: W("لە سەرەتاوە", "من البداية", "from the start"),
  toEnd: W("تا کۆتایی", "حتى النهاية", "to the end"),
  shape: W("شێوە", "الشكل", "Shape"),
  vertical: W("ستوونی 9:16", "عمودي 9:16", "Vertical 9:16"),
  square: W("چوارگۆشە 1:1", "مربع 1:1", "Square 1:1"),
  wide: W("پان 16:9", "عريض 16:9", "Wide 16:9"),
  blur: W("بە باکگراوندی تەمدار، هیچ لێ نابڕدرێت", "بخلفية ضبابية دون قص", "on a blurred background, nothing cut"),
  crop: W("پڕ دەکرێتەوە و لێ دەبڕدرێت", "يملأ الإطار مع قص الأطراف", "fills the frame, the edges are cropped"),
  speed: W("خێرایی", "السرعة", "Speed"),
  sound: W("دەنگ", "الصوت", "Sound"),
  mute: W("دەنگی ڤیدیۆکە دەکوژێتەوە", "يُكتم صوت الفيديو", "the video's own sound is muted"),
  music: W("مۆسیقا", "الموسيقى", "Music"),
  musicStyle: {
    ambient: W("ئارام (دروستکراو)", "هادئة (مولّدة)", "calm (generated)"),
    lofi: W("لۆ-فای (دروستکراو)", "لو-فاي (مولّدة)", "lo-fi (generated)"),
    drive: W("خێرا و بەهێز (دروستکراو)", "حماسية (مولّدة)", "upbeat (generated)"),
  },
  text: W("نووسین لەسەر ڤیدیۆ", "نص على الفيديو", "Text on the video"),
  logo: W("لۆگۆ", "الشعار", "Logo"),
  logoFromBrand: W("لۆگۆی دوکانەکەت", "شعار متجرك", "your shop's logo"),
  logoFromFile: W("وێنەی هاوپێچکراو", "الصورة المرفقة", "the attached picture"),
  corner: {
    "top-left": W("سەرەوەی چەپ", "أعلى اليسار", "top left"),
    "top-right": W("سەرەوەی ڕاست", "أعلى اليمين", "top right"),
    "bottom-left": W("خوارەوەی چەپ", "أسفل اليسار", "bottom left"),
    "bottom-right": W("خوارەوەی ڕاست", "أسفل اليمين", "bottom right"),
  },
  subtitles: W("ژێرنووس", "الترجمة النصية", "Subtitles"),
  subtitlesOn: W("قسەکان دەنووسرێنەوە بە زمانی خۆیان (لە پشکی AI دەژمێردرێت)", "يُكتب الكلام بلغته (يُحسب من رصيد الذكاء الاصطناعي)", "the speech is written in its own language (counted from the AI allowance)"),
  translated: W("و وەردەگێڕدرێت بۆ", "ثم يُترجم إلى", "then translated to"),
  langName: { ckb: W("کوردی سۆرانی", "الكردية السورانية", "Sorani Kurdish"), ar: W("عەرەبی", "العربية", "Arabic"), en: W("ئینگلیزی", "الإنجليزية", "English") } as Record<Lang, Record<Lang, string>>,
  free: W("دەستکارییەکانی تر بێ بەرامبەرن لەناو پلانەکەت", "بقية التعديلات مجانية ضمن خطتك", "The other edits are free inside your plan"),
  note: W("تێبینی", "ملاحظة", "Note"),
};

const range = (lang: Lang, from?: number, to?: number): string =>
  from === undefined && to === undefined ? WORDS.whole[lang] : `${from === undefined ? WORDS.fromStart[lang] : clock(from)} ${WORDS.to[lang]} ${to === undefined ? WORDS.toEnd[lang] : clock(to)}`;

/** The card lines of an edit: every operation, in the owner's language, with the real values. `files` maps an attachment id to its name. */
export function editCardLines(a: EditArgs, lang: Lang, o: { files: Record<string, string>; logoFromBrand: boolean; subtitlesAllowed: boolean }): CardLine[] {
  const lines: CardLine[] = [];
  a.clips.forEach((c, i) => {
    lines.push({ label: a.clips.length > 1 ? `${WORDS.piece[lang]} ${i + 1}` : WORDS.videos[lang], value: `${o.files[c.id] ?? c.id}: ${range(lang, c.from, c.to)}` });
  });
  if (a.shape) lines.push({ label: WORDS.shape[lang], value: `${WORDS[a.shape][lang]}, ${a.fit === "blur" ? WORDS.blur[lang] : WORDS.crop[lang]}` });
  if (a.speed !== undefined && a.speed !== 1) lines.push({ label: WORDS.speed[lang], value: `${a.speed}x` });
  if (a.mute) lines.push({ label: WORDS.sound[lang], value: WORDS.mute[lang] });
  if (a.music) lines.push({ label: WORDS.music[lang], value: WORDS.musicStyle[a.music][lang] });
  for (const t of a.text) lines.push({ label: WORDS.text[lang], value: `${t.text}${t.from !== undefined || t.to !== undefined ? ` (${range(lang, t.from, t.to)})` : ""}` });
  if (a.logo) lines.push({ label: WORDS.logo[lang], value: `${a.logoFile ? o.files[a.logoFile] ?? WORDS.logoFromFile[lang] : WORDS.logoFromBrand[lang]}, ${WORDS.corner[a.logo][lang]}` });
  if (a.subtitles && o.subtitlesAllowed) {
    lines.push({ label: WORDS.subtitles[lang], value: `${WORDS.subtitlesOn[lang]}${a.translateTo ? ` ${WORDS.translated[lang]} ${WORDS.langName[a.translateTo][lang]}` : ""}` });
  }
  lines.push({ label: WORDS.note[lang], value: WORDS.free[lang] });
  return lines;
}

/** The note a card carries when the owner asked for something that is left out and why (said before Confirm, never in silence). */
export const EDIT_NOTES = {
  noLogo: W("لۆگۆ لە تابی براندی دوکانەکەت نەمایە، بۆیە لۆگۆ زیاد ناکرێت. دەتوانیت لۆگۆکە لە تابی براند دابنێیت یان وێنەی لۆگۆ هاوپێچ بکەیت.", "لا يوجد شعار محفوظ في تبويب العلامة، فلن يُضاف شعار. احفظ الشعار هناك أو أرفق صورته.", "No logo is saved in your Brand tab, so no logo is added. Save one there or attach the logo picture."),
  noSubtitles: W("بڕی AI ـەکەت تەواو بووە، بۆیە ژێرنووس زیاد ناکرێت و ڤیدیۆکە بێ ژێرنووس دەکرێت. بە پلانێکی AI یان بە زیادکردنی باڵانس ژێرنووس دەکرێت.", "انتهت حصة الذكاء الاصطناعي، فلن تُضاف الترجمة النصية وسيُجهَّز الفيديو بدونها. يمكن إضافتها بباقة ذكاء اصطناعي أو بشحن الرصيد.", "Your AI allowance is used up, so subtitles are left out and the video is made without them. An AI plan or a top-up adds them."),
};

/** The reason codes a runner may report, and the words the owner gets (never provider text). */
export const EDIT_FAIL_CODES = ["toolong", "nofile", "badfile", "failed"] as const;
export type EditFailCode = (typeof EDIT_FAIL_CODES)[number];
export const editFailCode = (v: unknown): EditFailCode => ((EDIT_FAIL_CODES as readonly string[]).includes(String(v)) ? (v as EditFailCode) : "failed");

/** What the owner reads right after Confirm, and when an edit cannot start. */
export const EDIT_WORDS = {
  queued: W(
    "دەستکارییەکە دەستی پێکرد. چەند خولەکێک دەخایەنێت؛ کە تەواو بوو ڤیدیۆکە لەم چاتەدا دەردەکەوێت و پێت دەڵێم.",
    "بدأ التعديل. يستغرق بضع دقائق؛ عند اكتماله يظهر الفيديو في هذه المحادثة وأخبرك.",
    "The edit has started. It takes a few minutes; when it is done the video appears in this chat and I will tell you.",
  ),
  busy: W(
    "دوو دەستکاریی ڤیدیۆت لە کارکردندان. کە یەکێکیان تەواو بوو، داوای ئەمەیان بکە.",
    "لديك تعديلان للفيديو قيد التنفيذ. اطلب هذا بعد انتهاء أحدهما.",
    "Two video edits of yours are already running. Ask for this one when one of them finishes.",
  ),
};
