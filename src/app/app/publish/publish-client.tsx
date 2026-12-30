"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { upload } from "@/lib/upload-client";
import { ChevronLeft, ChevronRight, ImagePlus, Plus, Sparkles, X } from "lucide-react";

import { CAPTION_LIMITS, CITY_TAGS, captionProblems, mergeHashtags, YT_DESCRIPTION_MAX, YT_PRIVACY, YT_TITLE_MAX, ytDescriptionBytes, youtubeOptionProblems, youtubeTitle, type Target, type YtPrivacy } from "@/lib/merchant/caption";
import type { PublishOutcome } from "@/lib/merchant/publish-core";
import { tiktokProblems } from "@/lib/merchant/tiktok-rules";
import { useLang, useT } from "@/lib/i18n/client";

import { publishAction, suggestCaptionAction, tiktokContextAction, tiktokStatusAction, type TikTokContext } from "../actions";
import { friendlyError, kuDateTime } from "../format";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { SCREENS_FIX_WORDS, tooLargeWords } from "@/lib/i18n/screens-fix-words";
import { failureReason } from "@/lib/merchant/post-reason";
import { useZone } from "../zone-context";
import { inZone } from "@/lib/time-zone";
import { browserStore, clearDraft, readDraft, writeDraft } from "./draft";
import { cancelScheduledAction, dismissScheduledAction, listScheduled, schedulePublishAction, type ScheduledRow } from "./schedule-actions";
import { postAdviceAction, suggestHashtagsAction } from "./hashtags-action";
import type { PostAdvice } from "@/lib/orders/post-advice";
import { AdviceCard } from "../advice-card";
import { cityLabel } from "@/lib/orders/cities";
import { MAX_ACCOUNTS_PER_POST } from "@/lib/merchant/accounts-policy";
import { formatMoney } from "@/lib/shop/money";
import { imageToJpeg } from "./to-jpeg";
import { AiMediaPanel, type AiMediaConfig } from "./ai-media-panel";
import { TikTokFields, useTikTokForm } from "./tiktok-section";
import { storyVideoOutOfRange, withoutStoryBlocked } from "./story-ui";
import { carouselBlock, moveItem, roomFor, withoutCarouselBlocked } from "./carousel-ui";
import { fbVideoHint } from "./reel-ui";
import { ytShortHint } from "./short-ui";
import { youtubeShortCopy } from "@/lib/i18n/youtube-short";
import { telegramPublishWords } from "@/lib/i18n/telegram-publish";
import { TelegramFields, TelegramRow, defaultChannels, telegramComposerProblems, telegramPayload, toggleChannel, useTelegramForm, type TgChannelView } from "./telegram-section";

const ACCEPT = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";
const MAX_BYTES = 1024 * 1024 * 1024;

interface Media {
  url: string;
  pathname: string;
  type: "IMAGE" | "VIDEO";
  durationSec?: number;
}

/** One file of the post: being uploaded (`media` null) or ready. `src` is what the thumbnail shows (a local copy while it uploads). */
interface Slot {
  key: string;
  src: string;
  type: "IMAGE" | "VIDEO";
  media: Media | null;
  progress: number;
  /** The video's size as the browser reads it (only to tell the person whether Facebook will make a Reel of it; the server checks the file itself). */
  size?: { width: number; height: number };
}

function newKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function readDuration(file: File): Promise<{ durationSec?: number; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      const durationSec = Number.isFinite(v.duration) ? v.duration : undefined;
      const info = { durationSec, ...(v.videoWidth > 0 && v.videoHeight > 0 ? { width: v.videoWidth, height: v.videoHeight } : {}) };
      URL.revokeObjectURL(v.src);
      resolve(info);
    };
    v.onerror = () => resolve({});
    v.src = URL.createObjectURL(file);
  });
}

export function PublishClient({
  workspaceId,
  accounts,
  accountLists,
  products,
  initial,
  scheduled: initialScheduled,
  ai,
  ytPrivate = false,
  outside = false,
  telegramChannels,
  freeMaxMb,
}: {
  workspaceId: string;
  accounts: Record<Target, string | null>;
  /** Every connected account per platform; with more than one the person picks which. */
  accountLists: Record<Target, { id: string; name: string; avatarUrl: string | null }[]>;
  products: { id: string; name: string }[];
  /** A post to start from (a Studio ad or the autopilot's last post); `targets`, when given, are the only platforms switched on (e.g. TikTok from the videos list). */
  initial?: { productId?: string; caption: string; media: Media; targets?: Target[] };
  scheduled: ScheduledRow[];
  /** AI pictures and videos in the composer. */
  ai?: AiMediaConfig | null;
  /** True only while Google's review keeps every YouTube upload Private (coming-soon "youtube_public"); the note is shown only then. */
  ytPrivate?: boolean;
  /** A shop outside Iraq: no button for the hashtags of Iraqi cities. */
  outside?: boolean;
  /** The shop's Telegram channels; given only where Telegram is on for the workspace (it is what draws the Telegram row). */
  telegramChannels?: TgChannelView[];
  /** The upload limit of a workspace that pays nothing, in MB; left out for a paid one (1 GB). */
  freeMaxMb?: number;
}) {
  const t = useT();
  const lang = useLang();
  const shortCopy = youtubeShortCopy(lang);
  const tgw = telegramPublishWords(lang);

  // media: the files of the post, in order. One file is a normal post; two to ten pictures and/or videos are a carousel (the first is the cover).
  const fileInput = useRef<HTMLInputElement>(null);
  const [slots, setSlots] = useState<Slot[]>(() =>
    initial ? [{ key: "initial", src: initial.media.url, type: initial.media.type, media: initial.media, progress: 100 }] : [],
  );
  // The latest list, for the code that runs after an await (an upload that finishes later must not act on an old list).
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [mediaError, setMediaError] = useState<string | null>(null);


  // caption
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [suggesting, startSuggest] = useTransition();
  const [captionError, setCaptionError] = useState<string | null>(null);
  /** The draft an AI caption replaced, until the person undoes it or writes again. */
  const [captionBefore, setCaptionBefore] = useState<string | null>(null);

  // shop product card — price questions on the published post get this product's card
  const [productId, setProductId] = useState(initial?.productId ?? "");
  const [findingTags, startTags] = useTransition();
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<PostAdvice | null>(null);
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [advising, startAdvice] = useTransition();

  // surface: a normal post, or a 24-hour Story (Facebook and Instagram only, one picture or video, no caption)
  const [surface, setSurface] = useState<"FEED" | "STORY">("FEED");
  const story = surface === "STORY";
  // Facebook video: a Reel when the video is vertical and short (Auto), always a Reel, or always a plain video
  const [fbVideo, setFbVideo] = useState<"AUTO" | "REEL" | "VIDEO">("AUTO");
  const [aiMade, setAiMade] = useState(false);
  const storyRef = useRef(false);
  storyRef.current = story;

  // targets
  const [on, setOn] = useState<Record<Target, boolean>>(
    initial?.targets?.length
      ? { FB: false, IG: false, TT: false, YT: false, TG: false, ...Object.fromEntries(initial.targets.filter((k) => !!accounts[k]).map((k) => [k, true])) }
      : { FB: !!accounts.FB, IG: !!initial && !!accounts.IG, TT: false, YT: false, TG: false },
  );

  // tiktok
  // Which accounts each platform posts to, when there are several (the first, oldest, by default).
  const [sel, setSel] = useState<Record<Target, string[]>>(() => ({
    FB: accountLists.FB.slice(0, 1).map((a) => a.id),
    IG: accountLists.IG.slice(0, 1).map((a) => a.id),
    TT: accountLists.TT.slice(0, 1).map((a) => a.id),
    YT: accountLists.YT.slice(0, 1).map((a) => a.id),
    TG: [],
  }));
  const multi = (tg: Target) => accountLists[tg].length > 1;
  const chosenAccounts = (): Partial<Record<Target, string[]>> | undefined => {
    const out: Partial<Record<Target, string[]>> = {};
    for (const tg of ["FB", "IG", "TT", "YT"] as Target[]) if (on[tg] && multi(tg)) out[tg] = sel[tg];
    // Telegram channels are TelegramChat ids; the server takes them even when there is only one.
    if (telegramChannels && on.TG) out.TG = tgSel;
    return Object.keys(out).length ? out : undefined;
  };
  const toggleAccount = (tg: Target, id: string) =>
    setSel((s) => {
      // TikTok posts to one account at a time (its rules show one creator's settings).
      if (tg === "TT") return { ...s, TT: [id] };
      const has = s[tg].includes(id);
      // A post goes to at most MAX_ACCOUNTS_PER_POST accounts of one platform (the server holds the same line).
      if (!has && s[tg].length >= MAX_ACCOUNTS_PER_POST) return s;
      return { ...s, [tg]: has ? s[tg].filter((x) => x !== id) : [...s[tg], id] };
    });
  const [tt, setTt] = useState<TikTokContext | null>(null);
  const [ttError, setTtError] = useState<string | null>(null);
  const ttForm = useTikTokForm();
  const { privacy, allowComment, allowDuet, allowStitch, commercial, yourBrand, branded } = ttForm.form;
  // youtube — title and description follow the caption until the person edits them; privacy has no default
  const [ytTitle, setYtTitle] = useState<string | null>(null);
  const [ytDescription, setYtDescription] = useState<string | null>(null);
  const [ytPrivacy, setYtPrivacy] = useState<YtPrivacy | null>(null);
  const [ytKids, setYtKids] = useState<boolean | null>(null);
  // telegram — which channels, the post options, and the size of each video as picked (the files themselves are uploaded as before)
  const [tgSel, setTgSel] = useState<string[]>(() => defaultChannels(telegramChannels ?? []));
  const tgForm = useTelegramForm();
  const [tgBytes, setTgBytes] = useState<Record<string, number>>({});

  // publish
  const [publishing, startPublish] = useTransition();
  const [results, setResults] = useState<PublishOutcome[] | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [ttStatus, setTtStatus] = useState<string | null>(null);

  // scheduling — Facebook and Instagram only; TikTok is always posted live
  const [mode, setMode] = useState<"now" | "later">("now");
  const [runAtLocal, setRunAtLocal] = useState("");
  const zone = useZone();
  const [scheduled, setScheduled] = useState<ScheduledRow[]>(initialScheduled);
  const [scheduledMsg, setScheduledMsg] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, startCancel] = useTransition();
  const later = mode === "later";

  // draft — the work survives leaving the page (./draft.ts); restored once on arrival, then kept as it changes
  const [draftReady, setDraftReady] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);

  const targets = (Object.keys(on) as Target[]).filter((t) => on[t]);
  // The finished files, the first one (what every "is there a file" check reads), and what kind of post they make.
  const list = useMemo(() => slots.flatMap((x) => (x.media ? [x.media] : [])), [slots]);
  const media = list[0] ?? null;
  const carousel = list.length >= 2;
  const hasVideo = list.some((m) => m.type === "VIDEO");
  // "The post is one video": a carousel is never one video (TikTok shows its photo form, YouTube is off).
  const isVideo = !carousel && media?.type === "VIDEO";
  // The Facebook video choice is shown for one video going to Facebook as a normal post.
  const showFbVideo = on.FB && isVideo && !story;
  const reelSize = slots.length === 1 ? slots[0].size : undefined;
  const reelHint = fbVideoHint(fbVideo, reelSize, media?.durationSec);
  const shortHint = ytShortHint(reelSize, media?.durationSec);
  const uploading = slots.some((x) => !x.media);
  const room = roomFor(slots.length, story);

  // Bring back this workspace's unpublished draft, unless the page opened with a post of its own.
  useEffect(() => {
    const d = initial ? null : readDraft(browserStore(), workspaceId);
    if (d) {
      setCaption(d.caption);
      const restored = d.mediaList ?? (d.media ? [d.media] : []);
      if (restored.length) setSlots(restored.map((m, i) => ({ key: `draft-${i}`, src: m.url, type: m.type, media: m, progress: 100 })));
      setOn({
        FB: d.targets.includes("FB") && !!accounts.FB,
        IG: d.targets.includes("IG") && !!accounts.IG && !!d.media,
        TT: d.targets.includes("TT") && !!accounts.TT && !!d.media && d.mode === "now",
        YT: d.targets.includes("YT") && !!accounts.YT && !d.mediaList && d.media?.type === "VIDEO",
        TG: false,
      });
      setProductId(products.some((p) => p.id === d.productId) ? d.productId : "");
      setMode(d.mode);
      setRunAtLocal(d.runAtLocal);
      setSurface(d.surface === "STORY" ? "STORY" : "FEED");
      // The accounts that were ticked come back; one that is gone is left unticked, never swapped for another.
      setSel((s) => {
        const next = { ...s };
        for (const tg of ["FB", "IG", "TT", "YT"] as Target[]) {
          const kept = d.accounts?.[tg];
          if (kept && accountLists[tg].length > 1) next[tg] = kept.filter((id) => accountLists[tg].some((a) => a.id === id));
        }
        return next;
      });
      if (d.youtube) {
        setYtTitle(d.youtube.title);
        setYtDescription(d.youtube.description);
        setYtPrivacy(d.youtube.privacy);
        setYtKids(d.youtube.madeForKids);
      }
      setDraftRestored(true);
    }
    setDraftReady(true);
    // Once, on arrival: what changes afterwards is saved by the effect below, never restored over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the work as it changes.
  useEffect(() => {
    if (!draftReady) return;
    writeDraft(browserStore(), workspaceId, {
      caption,
      media,
      ...(carousel ? { mediaList: list } : {}),
      targets: (Object.keys(on) as Target[]).filter((k) => on[k] && k !== "TG"),
      productId,
      mode,
      runAtLocal,
      ...(story ? { surface } : {}),
      accounts: Object.fromEntries((["FB", "IG", "TT", "YT"] as Target[]).filter(multi).map((k) => [k, sel[k]])),
      ...(ytTitle !== null || ytDescription !== null || ytPrivacy !== null || ytKids !== null
        ? { youtube: { title: ytTitle, description: ytDescription, privacy: ytPrivacy, madeForKids: ytKids } }
        : {}),
      savedAt: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftReady, workspaceId, caption, media, list, carousel, on, productId, mode, runAtLocal, story, surface, sel, ytTitle, ytDescription, ytPrivacy, ytKids]);

  // Instagram and TikTok need media (photo or video); YouTube needs a video. Switch them off when that stops being true.
  useEffect(() => {
    setOn((o) => ({ ...o, IG: o.IG && !!media, TT: o.TT && !!media, YT: o.YT && isVideo }));
  }, [media, isVideo]);

  // A Story goes to Facebook and Instagram only: TikTok and YouTube are switched off, and a finished upload cannot switch them back on.
  useEffect(() => {
    if (story && (on.TT || on.YT)) setOn((o) => withoutStoryBlocked(o));
  }, [story, on.TT, on.YT]);

  // Telegram has no stories for bots: a Story switches it off (the row says why).
  useEffect(() => {
    if (story && on.TG) setOn((o) => ({ ...o, TG: false }));
  }, [story, on.TG]);

  // A carousel goes where it fits: Facebook and TikTok take pictures only, YouTube one video. Those switches go off and say why (below).
  const carouselBlockedOn = (["FB", "TT", "YT"] as Target[]).some((tg) => on[tg] && carouselBlock(tg, list));
  useEffect(() => {
    if (carouselBlockedOn) setOn((o) => withoutCarouselBlocked(o, list));
  }, [carouselBlockedOn, list]);

  // TikTok is never scheduled: scheduled mode switches it off, and a finished upload cannot switch it back on.
  useEffect(() => {
    if (later && on.TT) setOn((o) => ({ ...o, TT: false }));
  }, [later, on.TT]);

  // Load TikTok's creator_info the moment TikTok is switched on — its privacy
  // options and interaction switches must come from TikTok, not from us.
  useEffect(() => {
    if (!on.TT || tt) return;
    let cancelled = false;
    setTtError(null);
    tiktokContextAction(multi("TT") ? sel.TT[0] : undefined).then((r) => {
      if (cancelled) return;
      if (r.ok) setTt(r.ctx);
      else setTtError(friendlyError(r.error, t));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on.TT, tt, t, sel.TT[0]]);


  /** Add files to the post: each one appears as a thumbnail at once and uploads in turn. A story takes one file, a carousel up to ten. */
  async function pickFiles(files: File[]) {
    setMediaError(null);
    setResults(null);
    const asStory = storyRef.current;
    const room = roomFor(slotsRef.current.length, asStory);
    const picked: { file: File; slot: Slot }[] = [];
    let problem: string | null = null;
    for (const file of files) {
      if (!ACCEPT.split(",").includes(file.type)) {
        problem = t.publish.badType;
        continue;
      }
      if (file.size > MAX_BYTES) {
        problem = t.publish.tooBig;
        continue;
      }
      // Said before the wait. A picture is made smaller on its way (to JPEG), so only a video is judged here.
      if (freeMaxMb && file.type.startsWith("video/") && file.size > freeMaxMb * 1024 * 1024) {
        problem = tooLargeWords(lang, freeMaxMb * 1024 * 1024, true);
        continue;
      }
      if (picked.length >= room) {
        problem = asStory ? t.actions.publish.storyOneMedia : t.publish.carouselFull;
        break;
      }
      const type = file.type.startsWith("video/") ? "VIDEO" : "IMAGE";
      picked.push({ file, slot: { key: newKey(), src: URL.createObjectURL(file), type, media: null, progress: 0 } });
    }
    if (problem) setMediaError(problem);
    if (!picked.length) return;
    // The first file of a post switches Instagram (and TikTok) on, as it always did; adding more never switches anything back on.
    const first = slotsRef.current.length === 0;
    setSlots((s) => [...s, ...picked.map((x) => x.slot)]);
    for (const { file, slot } of picked) await uploadSlot(file, slot, first && slot === picked[0].slot);
  }

  async function uploadSlot(file: File, slot: Slot, switchOn: boolean) {
    const patch = (change: Partial<Slot>) => setSlots((s) => s.map((x) => (x.key === slot.key ? { ...x, ...change } : x)));
    const gone = () => !slotsRef.current.some((x) => x.key === slot.key);
    const type = slot.type;
    if (telegramChannels && type === "VIDEO") setTgBytes((b) => ({ ...b, [slot.key]: file.size }));
    try {
      const info = type === "VIDEO" ? await readDuration(file) : undefined;
      const durationSec = info?.durationSec;
      // Instagram accepts only JPEG, and TikTok's photo posts accept JPEG/WebP — convert everything else.
      const upFile = type === "IMAGE" && file.type !== "image/jpeg" ? await imageToJpeg(file, t.publish) : file;
      const ext = type === "IMAGE" ? "jpg" : (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "");
      const blob = await upload(`merchant/${workspaceId}/${Date.now()}.${ext}`, upFile, {
        access: "public",
        handleUploadUrl: "/api/app/upload",
        contentType: upFile.type,
        onUploadProgress: ({ percentage }) => patch({ progress: Math.round(percentage) }),
      });
      // Removed while it uploaded: nothing to attach it to any more.
      if (gone()) return;
      patch({ media: { url: blob.url, pathname: blob.pathname, type, durationSec }, progress: 100, ...(info?.width && info.height ? { size: { width: info.width, height: info.height } } : {}) });
      if (switchOn) setOn((o) => ({ ...o, IG: !!accounts.IG, TT: !!accounts.TT && !storyRef.current }));
    } catch (e) {
      if (gone()) return;
      setSlots((s) => s.filter((x) => x.key !== slot.key));
      if (slot.src.startsWith("blob:")) URL.revokeObjectURL(slot.src);
      setMediaError(t.publish.uploadFailed(e instanceof Error ? e.message : t.common.error));
    }
  }

  /** A picture or video the AI made becomes the post's media, as if it had been picked and uploaded. */
  function attachAi(m: Media, aiCaption?: string | null) {
    setMediaError(null);
    setResults(null);
    for (const x of slotsRef.current) if (x.src.startsWith("blob:")) URL.revokeObjectURL(x.src);
    setSlots([{ key: newKey(), src: m.url, type: m.type, media: m, progress: 100 }]);
    setOn((o) => ({ ...o, IG: !!accounts.IG, TT: !!accounts.TT && !storyRef.current }));
    if (aiCaption && !caption.trim()) setCaption(aiCaption);
  }

  function clearMedia() {
    for (const x of slotsRef.current) if (x.src.startsWith("blob:")) URL.revokeObjectURL(x.src);
    setSlots([]);
    if (fileInput.current) fileInput.current.value = "";
  }

  function removeSlot(key: string) {
    const gone = slotsRef.current.find((x) => x.key === key);
    if (gone?.src.startsWith("blob:")) URL.revokeObjectURL(gone.src);
    const left = slotsRef.current.filter((x) => x.key !== key);
    setSlots(left);
    setMediaError(null);
    if (!left.length && fileInput.current) fileInput.current.value = "";
  }

  function moveSlot(index: number, by: -1 | 1) {
    setSlots((s) => moveItem(s, index, index + by));
  }

  function suggest() {
    setCaptionError(null);
    const before = caption;
    startSuggest(async () => {
      const r = await suggestCaptionAction(before);
      if (r.ok) {
        setCaption(r.caption);
        // The person's own draft is never lost: one tap puts it back.
        // A second press keeps the first original, not the AI's earlier answer.
        setCaptionBefore((kept) => kept ?? (before.trim() ? before : null));
      } else setCaptionError(friendlyError(r.error, t));
    });
  }

  const limit = targets.length ? Math.min(...targets.map((t) => CAPTION_LIMITS[t])) : CAPTION_LIMITS.IG;
  const captionIssues = captionProblems(caption, targets);
  const ttIssues = useMemo(
    () =>
      on.TT && tt
        ? tiktokProblems(
            { privacy, commercial, yourBrand, branded, durationSec: carousel ? undefined : media?.durationSec },
            { privacyOptions: tt.privacyOptions, maxDurationSec: tt.maxDurationSec },
          )
        : [],
    [on.TT, tt, privacy, commercial, yourBrand, branded, media?.durationSec, carousel],
  );

  const youtube = { title: ytTitle ?? youtubeTitle(caption), description: ytDescription ?? caption, privacy: ytPrivacy, madeForKids: ytKids };
  const ytIssues = on.YT ? youtubeOptionProblems(youtube) : [];
  const blockers: string[] = [];
  if (!targets.length) blockers.push(t.publish.blockPickTarget);
  // A story is exactly one picture or video and has no caption, so only the picture or video matters.
  if (story) {
    if (!media) blockers.push(t.actions.publish.storyNeedsMedia);
  } else if (!caption.trim() && !media) blockers.push(t.publish.blockNeedContent);
  // A story is exactly one file: the others have to go (or it is a normal post).
  if (story && list.length > 1) blockers.push(t.actions.publish.storyOneMedia);
  if (uploading) blockers.push(t.publish.blockUploading);
  if (captionIssues.length && !story) blockers.push(t.publish.blockCaptionLong);
  if ((["FB", "IG", "TT", "YT"] as Target[]).some((tg) => on[tg] && multi(tg) && !sel[tg].length)) blockers.push(t.publish.blockPickAccount);
  if (on.YT && !isVideo) blockers.push(t.publish.ytVideoOnly);
  if (ytIssues.includes("title") || ytIssues.includes("description")) blockers.push(t.publish.blockYtTitle);
  if (ytIssues.includes("brackets")) blockers.push(t.publish.blockYtBrackets);
  if (ytIssues.includes("privacy")) blockers.push(t.publish.blockYtPrivacy);
  if (on.TT && !tt) blockers.push(t.publish.blockTtInfo);
  if (on.TT && ttIssues.includes("privacy"))
    blockers.push(isVideo ? t.publish.blockTtPrivacyVideo : t.publish.blockTtPrivacyPost);
  if (on.TT && ttIssues.includes("commercial")) blockers.push(t.publish.blockTtCommercial);
  if (on.TT && ttIssues.includes("branded-private")) blockers.push(t.publish.blockTtBranded);
  if (on.TT && ttIssues.includes("duration")) blockers.push(t.publish.blockTtDuration);
  const tgProblems =
    on.TG && !story
      ? telegramComposerProblems(
          { caption, count: list.length, split: tgForm.form.split, videoBytes: slots.flatMap((x) => (x.media && x.type === "VIDEO" && tgBytes[x.key] ? [tgBytes[x.key]] : [])) },
          tgw,
        )
      : [];
  if (on.TG && !tgSel.length) blockers.push(tgw.blockPickChannel);
  blockers.push(...tgProblems);
  if (later && !runAtLocal) blockers.push(t.publish.blockPickTime);

  /** The Facebook video choice, sent only when it matters: a Facebook post of one video that is not a story. */
  function fbVideoFields(): { fbVideo?: "REEL" | "VIDEO"; aiGenerated?: true } {
    if (!showFbVideo) return {};
    return { ...(fbVideo !== "AUTO" ? { fbVideo } : {}), ...(aiMade && fbVideo !== "VIDEO" ? { aiGenerated: true as const } : {}) };
  }

  function publish() {
    setPublishError(null);
    setResults(null);
    setTtStatus(null);
    startPublish(async () => {
      // A Story carries no caption, product tag, TikTok or YouTube options: only the picture or video and the accounts.
      const r = await publishAction(
        story
          ? { caption: "", targets, media: media ?? undefined, accounts: chosenAccounts(), surface: "STORY" }
          : {
              caption,
              targets,
              media: media ?? undefined,
              ...(carousel ? { mediaList: list } : {}),
              tiktok: on.TT ? { privacy, allowComment, allowDuet, allowStitch, commercial, yourBrand, branded } : undefined,
              accounts: chosenAccounts(),
              youtube: on.YT ? youtube : undefined,
              ...(on.TG ? { telegram: telegramPayload(tgForm.form) } : {}),

              productId: productId || undefined,
              ...fbVideoFields(),
            },
      );
      if (!r.ok) {
        setPublishError(r.error);
        return;
      }
      setResults(r.results);
      // Out on at least one platform: the draft is done. If everything failed it stays, to try again.
      if (r.results.some((x) => x.ok)) clearDraft(browserStore(), workspaceId);
      const ttResult = r.results.find((x) => x.target === "TT" && x.ok && x.publishId);
      if (ttResult?.publishId) pollTikTok(ttResult.publishId, ttResult.accountId);
    });
  }

  function schedule() {
    setPublishError(null);
    setScheduledMsg(null);
    startPublish(async () => {
      const r = await schedulePublishAction(
        story
          ? { caption: "", targets, media: media ?? undefined, accounts: chosenAccounts(), surface: "STORY" }
          : { caption, targets, media: media ?? undefined, ...(carousel ? { mediaList: list } : {}), productId: productId || undefined, youtube: on.YT ? youtube : undefined, accounts: chosenAccounts(), ...fbVideoFields(), ...(on.TG ? { telegram: telegramPayload(tgForm.form) } : {}) },
        runAtLocal,
        zone,
      );
      if (!r.ok) {
        setPublishError(r.error);
        return;
      }
      reset();
      setRunAtLocal("");
      clearDraft(browserStore(), workspaceId);
      setScheduledMsg(t.publish.scheduledMsg(kuDateTime(r.runAt, t, zone)));
      setScheduled(await listScheduled({ failures: true }));
    });
  }

  function cancelScheduled(id: string) {
    setCancelError(null);
    startCancel(async () => {
      const r = await cancelScheduledAction(id);
      if (!r.ok) setCancelError(r.error);
      setScheduled(await listScheduled({ failures: true }));
    });
  }

  function dismissScheduled(id: string) {
    setCancelError(null);
    startCancel(async () => {
      const r = await dismissScheduledAction(id);
      if (!r.ok) setCancelError(r.error);
      setScheduled(await listScheduled({ failures: true }));
    });
  }

  function chooseSurface(next: "FEED" | "STORY") {
    setSurface(next);
    setPublishError(null);
    setScheduledMsg(null);
  }

  function chooseMode(m: "now" | "later") {
    setMode(m);
    setPublishError(null);
    setScheduledMsg(null);
  }

  function pollTikTok(publishId: string, accountId?: string, attempt = 0) {
    setTtStatus("PROCESSING");
    tiktokStatusAction(publishId, accountId).then((s) => {
      if (!s.ok) return setTtStatus(`ERROR:${s.error}`);
      if (s.status === "PUBLISH_COMPLETE") return setTtStatus("PUBLISH_COMPLETE");
      if (s.status === "FAILED") return setTtStatus(`ERROR:${s.failReason ?? "failed"}`);
      if (attempt < 24) setTimeout(() => pollTikTok(publishId, accountId, attempt + 1), 5000);
      else setTtStatus("SLOW");
    });
  }

  function reset() {
    clearMedia();
    setCaption("");
    setCaptionBefore(null);
    setSurface("FEED");
    setFbVideo("AUTO");
    setAiMade(false);
    setResults(null);
    setTtStatus(null);
    ttForm.reset();
    tgForm.reset();
    setProductId("");
    setYtTitle(null);
    setYtDescription(null);
    setYtPrivacy(null);
    setYtKids(null);
  }

  function discardDraft() {
    reset();
    setOn({ FB: !!accounts.FB, IG: false, TT: false, YT: false, TG: false });
    setSel((s) => ({ ...s, FB: accountLists.FB.slice(0, 1).map((a) => a.id), IG: accountLists.IG.slice(0, 1).map((a) => a.id), TT: accountLists.TT.slice(0, 1).map((a) => a.id), YT: accountLists.YT.slice(0, 1).map((a) => a.id) }));
    setMode("now");
    setRunAtLocal("");
    clearDraft(browserStore(), workspaceId);
    setDraftRestored(false);
  }

  if (results) {
    return (
      <div className="gm-narrow">
        <h2 className="gm-title kufi">{t.publish.resultsTitle}</h2>
        <div className="gm-card" style={{ marginTop: 12 }}>
          {results.map((r) => (
            <div key={`${r.target}-${r.accountId ?? ""}`} className="gm-target">
              <div>
                <p>
                  {t.platform[r.target]}
                  {r.accountName && <small dir="auto"> · {r.accountName}</small>}
                </p>
                {r.ok ? (
                  <small>
                    {r.target === "TT"
                      ? ttStatus === "PUBLISH_COMPLETE"
                        ? t.publish.ttPosted
                        : ttStatus?.startsWith("ERROR:")
                          ? t.publish.ttRejected(friendlyError(ttStatus.slice(6), t))
                          : ttStatus === "SLOW"
                            ? isVideo
                              ? t.publish.ttSlowVideo
                              : t.publish.ttSlowPost
                            : isVideo
                              ? t.publish.ttBusyVideo
                              : t.publish.ttBusyPost
                      : r.surface === "STORY"
                        ? t.publish.storyPosted
                        : r.reel
                          ? t.publish.reelPosted
                          : r.short
                            ? shortCopy.posted
                            : t.publish.posted}
                  </small>
                ) : (
                  <small className="gm-err" style={{ margin: 0 }}>{failureReason(r.target, r.error, lang)}</small>
                )}
              </div>
              {r.ok && r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer" className="gm-btn quiet small">{t.common.view}</a>
              ) : (
                <span className={`gm-badge ${r.ok ? "" : "warn"}`}>{r.ok ? t.publish.succeeded : t.publish.failed}</span>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="gm-btn block" style={{ marginTop: 14 }} onClick={reset}>
          {t.publish.newPost}
        </button>
      </div>
    );
  }

  return (
    <div className="gm-narrow">
      <h2 className="gm-title kufi">{t.publish.title}</h2>
      <p className="gm-sub">{t.publish.sub}</p>
      {draftRestored && (caption.trim() || media) && (
        <p className="gm-note">
          {t.publish.draftRestored}{" "}
          <button type="button" className="gm-link gm-linkbtn" onClick={discardDraft}>
            {t.publish.discardDraft}
          </button>
        </p>
      )}

      {/* post or story: a story is Facebook and Instagram only, one picture or video, no caption */}
      {(accounts.FB || accounts.IG) && (
        <div className="gm-card" style={{ marginTop: 12 }}>
          <div className="gm-target">
            <p>{t.publish.surfaceSec}</p>
            <div className="gm-chips" role="group" aria-label={t.publish.surfaceSec}>
              <button type="button" className="gm-chip" aria-pressed={!story} onClick={() => chooseSurface("FEED")}>
                {t.publish.surfacePost}
              </button>
              <button type="button" className="gm-chip" aria-pressed={story} onClick={() => chooseSurface("STORY")}>
                {t.publish.surfaceStory}
              </button>
            </div>
          </div>
          {story && (
            <p className="gm-hint" style={{ margin: "4px 0 0" }}>
              {t.publish.storyNoCaption}
              {isVideo ? ` ${t.publish.storyVideoHint}` : ""}
            </p>
          )}
        </div>
      )}

      {/* Facebook video: Reel or plain video (the server looks at the file itself; this only says what to expect) */}
      {showFbVideo && (
        <div className="gm-card" style={{ marginTop: 12 }}>
          <div className="gm-target">
            <p>{t.publish.fbVideoSec}</p>
            <div className="gm-chips" role="group" aria-label={t.publish.fbVideoSec}>
              {(["AUTO", "REEL", "VIDEO"] as const).map((k) => (
                <button key={k} type="button" className="gm-chip" aria-pressed={fbVideo === k} onClick={() => setFbVideo(k)}>
                  {k === "AUTO" ? t.publish.fbVideoAuto : k === "REEL" ? t.publish.fbVideoReel : t.publish.fbVideoPlain}
                </button>
              ))}
            </div>
          </div>
          <p className="gm-hint" style={{ margin: "4px 0 0" }}>
            {reelHint === "reel" ? t.publish.fbVideoWillReel : reelHint === "plain" ? t.publish.fbVideoWillPlain : reelHint === "bad" ? t.publish.fbVideoNotReel : t.publish.fbVideoUnknown}
          </p>
          {fbVideo !== "VIDEO" && (
            <label className="gm-check" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <input type="checkbox" checked={aiMade} onChange={(e) => setAiMade(e.target.checked)} />
              <span>{t.publish.fbVideoAi}</span>
            </label>
          )}
        </div>
      )}

      {/* media: one file is a normal post; 2 to 10 pictures and/or videos are a carousel (the first is the cover) */}
      {slots.length === 1 ? (
        <div className="gm-card">
          {slots[0].type === "VIDEO" ? (
            <video src={slots[0].src} className="gm-preview" controls playsInline muted />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={slots[0].src} alt="" className="gm-preview" />
          )}
          {!slots[0].media && slots[0].progress < 100 && (
            <div className="gm-progress" aria-label={t.publish.uploadAria}>
              <i style={{ width: `${slots[0].progress}%` }} />
            </div>
          )}
          <div className="gm-between" style={{ marginTop: 10 }}>
            <span className="gm-time">
              {media ? (isVideo && media.durationSec ? t.publish.videoSecs(Math.round(media.durationSec)) : t.publish.ready) : t.publish.uploading(slots[0].progress)}
            </span>
            <button type="button" className="gm-btn quiet small" onClick={clearMedia} disabled={uploading}>
              <X size={14} aria-hidden="true" /> {t.publish.remove}
            </button>
          </div>
          {room > 0 && (
            <button type="button" className="gm-btn quiet small" style={{ marginTop: 8 }} onClick={() => fileInput.current?.click()}>
              <Plus size={14} aria-hidden="true" /> {t.publish.addMore}
            </button>
          )}
        </div>
      ) : slots.length > 1 ? (
        <div className="gm-card">
          <div className="gm-between">
            <b>{t.publish.carouselLabel(slots.length)}</b>
            <button type="button" className="gm-btn quiet small" onClick={clearMedia} disabled={uploading}>
              <X size={14} aria-hidden="true" /> {t.publish.remove}
            </button>
          </div>
          <p className="gm-hint" style={{ margin: "4px 0 0" }}>{t.publish.carouselHint}</p>
          <div className="gm-slots">
            {slots.map((x, i) => (
              <div key={x.key} className="gm-slot">
                {x.type === "VIDEO" ? (
                  <video src={x.src} muted playsInline preload="metadata" aria-label={t.publish.itemLabel(i + 1)} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={x.src} alt={t.publish.itemLabel(i + 1)} />
                )}
                <span className="gm-slot-n" aria-hidden="true">{t.fmt.num(i + 1)}</span>
                {!x.media && (
                  <div className="gm-progress" aria-label={t.publish.uploadAria}>
                    <i style={{ width: `${x.progress}%` }} />
                  </div>
                )}
                <div className="gm-slot-bar">
                  <button type="button" className="gm-slot-move" onClick={() => moveSlot(i, -1)} disabled={i === 0} aria-label={t.publish.moveEarlier} title={t.publish.moveEarlier}>
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => removeSlot(x.key)} aria-label={t.publish.removeItem(i + 1)} title={t.publish.removeItem(i + 1)}>
                    <X size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="gm-slot-move" onClick={() => moveSlot(i, 1)} disabled={i === slots.length - 1} aria-label={t.publish.moveLater} title={t.publish.moveLater}>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          {room > 0 ? (
            <button type="button" className="gm-btn quiet small" style={{ marginTop: 10 }} onClick={() => fileInput.current?.click()}>
              <Plus size={14} aria-hidden="true" /> {t.publish.addMore}
            </button>
          ) : (
            !story && <p className="gm-hint" style={{ margin: "10px 0 0" }}>{t.publish.carouselFull}</p>
          )}
        </div>
      ) : (
        <label className="gm-drop" htmlFor="gm-media">
          <ImagePlus size={26} aria-hidden="true" />
          <b>{t.publish.dropTitle}</b>
          {freeMaxMb ? SCREENS_FIX_WORDS[lang].uploadHint(t.fmt.digits(freeMaxMb)) : t.publish.dropHint}
        </label>
      )}
      <input
        ref={fileInput}
        id="gm-media"
        type="file"
        accept={ACCEPT}
        multiple={!story}
        hidden
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          // Reset so picking the same file again (after removing it) still fires.
          e.target.value = "";
          if (picked.length) void pickFiles(picked);
        }}
      />
      {mediaError && <p className="gm-err">{mediaError}</p>}
      {story && storyVideoOutOfRange(media) && <p className="gm-note warn">{t.publish.storyVideoLength}</p>}

      {/* or make it with the AI: a picture, or a video like the ones of the video section */}
      {ai && (
        // Kept mounted while a picture is attached (only hidden): the idea and the references are still there if the owner removes it and tries again.
        <div hidden={slots.length > 0}>
          <AiMediaPanel workspaceId={workspaceId} config={ai} productId={productId} disabled={uploading} hasMedia={slots.length > 0} onMedia={attachAi} />
        </div>
      )}

      {/* caption and product card: a story has neither */}
      {!story && (
      <>
      <p className="gm-sec">{t.publish.captionSec}</p>
      <textarea
        id="gm-caption"
        className="gm-textarea"
        rows={5}
        dir="auto"
        value={caption}
        readOnly={suggesting}
        onChange={(e) => {
          setCaption(e.target.value);
          setCaptionBefore(null);
        }}
        placeholder={t.publish.captionPlaceholderShop}
        aria-label={t.publish.captionAria}
      />
      <div className="gm-between" style={{ marginTop: 8, flexWrap: "wrap" }}>
        <div className="gm-row" style={{ gap: 6, flexWrap: "wrap" }}>
          {/* Both are shop tools: the product-caption writer and the shops' city hashtags. */}
          <button type="button" className="gm-btn quiet small" onClick={suggest} disabled={suggesting}>
            <Sparkles size={14} aria-hidden="true" />
            {suggesting ? t.common.writing : t.publish.writeForMe}
          </button>
          {captionBefore !== null && !suggesting && (
            <button
              type="button"
              className="gm-btn quiet small"
              onClick={() => {
                setCaption(captionBefore);
                setCaptionBefore(null);
              }}
            >
              {t.publish.undoCaption}
            </button>
          )}
          {!outside && (
            <button type="button" className="gm-btn quiet small" onClick={() => setCaption((c) => mergeHashtags(c, CITY_TAGS))}>
              {t.publish.cityTags}
            </button>
          )}
          <button
            type="button"
            className="gm-btn quiet small"
            disabled={findingTags}
            onClick={() =>
              startTags(async () => {
                setTagsError(null);
                const r = await suggestHashtagsAction(productId || null);
                if (r.ok) setCaption((c) => mergeHashtags(c, r.tags));
                else setTagsError(r.error);
              })
            }
          >
            {findingTags ? t.publish.suggestingTags : t.publish.suggestTags}
          </button>
          {tagsError && <span className="gm-err" role="alert">{tagsError}</span>}
          <button
            type="button"
            className="gm-btn quiet small"
            disabled={advising || (!caption.trim() && !media)}
            onClick={() =>
              startAdvice(async () => {
                setAdviceError(null);
                const r = await postAdviceAction({ caption, mediaUrl: media?.url ?? null, mediaType: media?.type ?? null, productId: productId || null });
                if (r.ok) setAdvice(r.advice);
                else setAdviceError(r.error);
              })
            }
          >
            {advising ? t.publish.advice.working : t.publish.advice.button}
          </button>
        </div>
        <span className={`gm-time ${captionIssues.length ? "gm-err" : ""}`} style={{ margin: 0 }}>
          {t.fmt.num([...caption].length)} / {t.fmt.num(limit)}
        </span>
      </div>
      {captionError && <p className="gm-err">{captionError}</p>}
      {adviceError && <p className="gm-err" role="alert">{adviceError}</p>}
      {advice && <AdviceCard a={advice} onClose={() => setAdvice(null)} />}

      {/* product card */}
      {products.length > 0 && (
        <div className="gm-field" style={{ marginTop: 14 }}>
          <label htmlFor="gm-product">{t.publish.productLabel}</label>
          <select id="gm-product" className="gm-input" value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">{t.publish.noProduct}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <p className="gm-hint">{t.publish.productHint}</p>
        </div>
      )}
      </>
      )}

      {/* targets */}
      <p className="gm-sec">{t.publish.whereSec}</p>
      <div className="gm-card">
        {(["FB", "IG", "TT", "YT"] as Target[]).map((tg) => {
          // With several accounts the row names the ticked ones: the ones that get the post.
          const ticked = multi(tg) ? accountLists[tg].filter((a) => sel[tg].includes(a.id)).map((a) => a.name).join(t.fmt.listSep) : "";
          const account = accounts[tg] && (multi(tg) ? ticked || t.publish.blockPickAccount : accounts[tg]);
          const needsMedia = tg === "YT" ? !isVideo : (tg === "IG" || tg === "TT") && !media;
          // A story has no TikTok or YouTube form: the switch stays off and says why, in words.
          const storyBlocked = story && (tg === "TT" || tg === "YT");
          // A carousel some platform cannot take (Facebook and TikTok: pictures only; YouTube: one video): off, with the reason in words.
          const carouselReason = carouselBlock(tg, list);
          const disabled = !account || needsMedia || (later && tg === "TT") || storyBlocked || !!carouselReason;
          return (
            <Fragment key={tg}>
            <div className="gm-target">
              <div>
                <p>{t.platform[tg]}</p>
                <small>
                  {storyBlocked ? (
                    tg === "TT" ? t.actions.publish.storyNoTiktok : t.actions.publish.storyNoYoutube
                  ) : later && tg === "TT" ? (
                    t.publish.ttLiveOnly
                  ) : !account ? (
                    <Link href="/app/settings" className="gm-link">{t.publish.notConnected}</Link>
                  ) : carouselReason ? (
                    <>{account} · {t.actions.publish[carouselReason]}</>
                  ) : needsMedia && tg === "YT" && media ? (
                    // A photo is attached: YouTube will not take it.
                    <>{account} · {t.publish.ytVideoOnly}</>
                  ) : needsMedia ? (
                    // Connected, but Instagram and TikTok can'tg post text alone: say
                    // which account it is and offer the missing step right here.
                    <>
                      {account} ·{" "}
                      <button type="button" className="gm-link gm-linkbtn" onClick={() => fileInput.current?.click()}>
                        {tg === "YT" ? t.publish.addVideoFirst : t.publish.addMediaFirst}
                      </button>
                    </>
                  ) : (
                    account
                  )}
                </small>
              </div>
              <button
                type="button"
                role="switch"
                className="gm-knob"
                aria-checked={on[tg] && !disabled}
                aria-label={t.platform[tg]}
                disabled={disabled}
                onClick={() => setOn((o) => ({ ...o, [tg]: !o[tg] }))}
              >
                <i />
              </button>
            </div>
            {on[tg] && multi(tg) && (
              <div className="gm-stack" style={{ gap: 2, paddingInlineStart: 14, marginBottom: 8 }}>
                <small className="gm-hint" style={{ margin: 0 }}>{tg === "TT" ? t.publish.pickOneAccount : t.publish.pickAccounts}</small>
                {accountLists[tg].map((a) => (
                  <label key={a.id} className="gm-radio" style={{ padding: "4px 0" }}>
                    <input
                      type={tg === "TT" ? "radio" : "checkbox"}
                      name={`acc-${tg}`}
                      checked={sel[tg].includes(a.id)}
                      onChange={() => {
                        toggleAccount(tg, a.id);
                        if (tg === "TT") setTt(null);
                      }}
                    />
                    <span dir="auto">{a.name}</span>
                  </label>
                ))}
                {tg !== "TT" && sel[tg].length >= 2 && (
                  <small className="gm-note warn" style={{ margin: "4px 0 0" }}>{t.publish.sameContentWarn(sel[tg].length, t.platform[tg])}</small>
                )}
                {tg !== "TT" && accountLists[tg].length > MAX_ACCOUNTS_PER_POST && (
                  <small className="gm-hint" style={{ margin: 0 }}>{t.publish.maxAccounts(MAX_ACCOUNTS_PER_POST)}</small>
                )}
              </div>
            )}
            {tg === "YT" && !story && ytPrivate && <p className="gm-hint">{t.publish.ytPrivate}</p>}
            </Fragment>
          );
        })}
        {telegramChannels && (
          <TelegramRow
            t={t}
            w={tgw}
            channels={telegramChannels}
            account={accounts.TG}
            on={on.TG}
            storyBlocked={story}
            selected={tgSel}
            onToggle={() => setOn((o) => ({ ...o, TG: !o.TG }))}
            onPick={(id) => setTgSel((x) => toggleChannel(x, id))}
          />
        )}
      </div>

      {/* youtube — the person sets title, description and privacy for every upload */}
      {on.YT && (
        <div className="gm-tt">
          <p className="gm-sec" style={{ marginTop: 0 }}>{t.publish.ytSec}</p>
          <div className="gm-field">
            <label htmlFor="yt-title">{t.publish.ytTitle}</label>
            <input
              id="yt-title"
              className="gm-input"
              dir="auto"
              maxLength={YT_TITLE_MAX}
              value={youtube.title}
              onChange={(e) => setYtTitle(e.target.value)}
            />
            <small className="gm-hint">
              {Array.from(youtube.title).length} / {YT_TITLE_MAX}
            </small>
          </div>
          <div className="gm-field">
            <label htmlFor="yt-description">{t.publish.ytDescription}</label>
            <textarea
              id="yt-description"
              className="gm-textarea"
              dir="auto"
              rows={4}
              value={youtube.description}
              onChange={(e) => setYtDescription(e.target.value)}
            />
            <small className="gm-hint">
              {ytTitle === null && ytDescription === null ? `${t.publish.ytFromCaption} · ` : ""}
              {ytDescriptionBytes(youtube.description)} / {YT_DESCRIPTION_MAX}
            </small>
          </div>
          {shortHint !== "unknown" && <small className="gm-hint">{shortHint === "short" ? shortCopy.willBeShort : shortCopy.notShort}</small>}
          <div role="radiogroup" aria-label={t.publish.ytPrivacy}>
            <p className="gm-sub" style={{ margin: "4px 0 0", fontWeight: 600 }}>{t.publish.ytPrivacy}</p>
            {YT_PRIVACY.map((p) => (
              <label key={p} className="gm-radio">
                <input type="radio" name="yt-privacy" value={p} checked={ytPrivacy === p} onChange={() => setYtPrivacy(p)} />
                <span>{t.publish.ytPrivacyOptions[p]}</span>
              </label>
            ))}
          </div>
          <div role="radiogroup" aria-label={t.publish.ytKids}>
            <p className="gm-sub" style={{ margin: "4px 0 0", fontWeight: 600 }}>{t.publish.ytKids}</p>
            {([true, false] as const).map((k) => (
              <label key={String(k)} className="gm-radio">
                <input type="radio" name="yt-kids" checked={ytKids === k} onChange={() => setYtKids(k)} />
                <span>{k ? t.publish.ytKidsOptions.yes : t.publish.ytKidsOptions.no}</span>
              </label>
            ))}
            <small className="gm-hint">{t.publish.ytKidsHint}</small>
          </div>
        </div>
      )}

      {/* tiktok — the audited elements, all of them */}
      {on.TT && <TikTokFields t={t} tt={tt} error={ttError} isVideo={isVideo} form={ttForm.form} set={ttForm.set} />}

      {/* telegram — silent, protect, pin, link preview, long text as a second message, and the live limits */}
      {telegramChannels && on.TG && !story && (
        <TelegramFields w={tgw} form={tgForm.form} set={tgForm.set} textLength={caption.trim().length} count={list.length} problems={tgProblems} />
      )}

      {/* when */}
      <div className="gm-card" style={{ marginTop: 14 }}>
        <div className="gm-target">
          <p>{t.publish.whenSec}</p>
          <div className="gm-chips" role="group" aria-label={t.publish.whenSec}>
            <button type="button" className="gm-chip" aria-pressed={!later} onClick={() => chooseMode("now")}>
              {t.publish.now}
            </button>
            <button type="button" className="gm-chip" aria-pressed={later} onClick={() => chooseMode("later")}>
              {t.publish.later}
            </button>
          </div>
        </div>
        {later && (
          <div className="gm-field" style={{ marginTop: 4 }}>
            <label htmlFor="gm-runat">{inZone(t.publish.runAt, zone, t)}</label>
            <input id="gm-runat" type="datetime-local" className="gm-input" value={runAtLocal} onChange={(e) => setRunAtLocal(e.target.value)} />
          </div>
        )}
      </div>

      {/* publish */}
      {blockers.length > 0 && targets.length > 0 && (
        <ul className="gm-hint" style={{ margin: "14px 0 0", paddingInlineStart: 18 }}>
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      {publishError && <p className="gm-err">{publishError}</p>}
      {scheduledMsg && <p className="gm-ok">{scheduledMsg}</p>}
      <button type="button" className="gm-btn block" style={{ marginTop: 14 }} onClick={later ? schedule : publish} disabled={blockers.length > 0 || publishing}>
        {later
          ? publishing
            ? t.publish.scheduling
            : t.publish.schedule
          : publishing
            ? t.publish.publishing
            : targets.length
              ? t.publish.publishTo(targets.map((x) => t.platform[x]).join(t.fmt.listSep))
              : t.publish.publishBtn}
      </button>
      {publishing && !later && on.IG && hasVideo && <p className="gm-hint">{t.publish.igVideoWait}</p>}

      {/* scheduled posts */}
      {scheduled.length > 0 && (
        <>
          <p className="gm-sec">{t.publish.scheduledSec}</p>
          <div className="gm-card">
            {scheduled.map((p) => (
              <div key={p.id} className="gm-target" style={{ alignItems: "flex-start" }}>
                <div>
                  <p dir="auto">
                    {p.surface === "STORY" ? <span className="gm-badge">{t.publish.storyBadge}</span> : p.status === "LATE" ? POSTS_WORDS[lang].lateVideo : p.caption || "—"}
                    {p.items ? <> <span className="gm-badge">{t.publish.carouselBadge(p.items)}</span></> : null}
                  </p>
                  <small>
                    {kuDateTime(p.runAt, t, zone)} · {p.targets.map((x) => t.platform[x]).join(t.fmt.listSep)}
                  </small>
                  {p.failures?.length
                    ? p.failures.map((f, i) => (
                        <small key={i} className="gm-err" style={{ display: "block", margin: 0 }}>
                          {t.platform[f.target]}
                          {f.accountName ? <> (<span dir="auto">{f.accountName}</span>)</> : null}: {failureReason(f.target, f.error, lang)}
                        </small>
                      ))
                    : p.status === "FAILED" && p.lastError && (
                        <small className="gm-err" style={{ display: "block", margin: 0 }}>{failureReason(undefined, p.lastError, lang)}</small>
                      )}
                </div>
                {p.status === "PENDING" ? (
                  <button type="button" className="gm-btn quiet small" onClick={() => cancelScheduled(p.id)} disabled={cancelling}>
                    {t.publish.cancel}
                  </button>
                ) : p.status === "LATE" ? (
                  <span className="gm-badge warn">{t.publish.failed}</span>
                ) : p.status === "FAILED" || p.status === "PARTLY" ? (
                  <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className="gm-badge warn">{p.status === "PARTLY" ? POSTS_WORDS[lang].partly : t.publish.failed}</span>
                    <button type="button" className="gm-btn quiet small" onClick={() => dismissScheduled(p.id)} disabled={cancelling}>
                      {t.publish.dismiss}
                    </button>
                  </span>
                ) : (
                  <span className="gm-badge">{t.publish.sendingNow}</span>
                )}
              </div>
            ))}
          </div>
          {cancelError && <p className="gm-err">{cancelError}</p>}
        </>
      )}
    </div>
  );
}

