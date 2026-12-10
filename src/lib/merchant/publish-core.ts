// Publishing, without a session. The composer's server action authenticates and
// then calls publishForWorkspace; the scheduled-post cron route calls it with no
// session at all, so nothing in here may read cookies, headers or the current
// user. Everything it needs comes in through `ws` and `input`.

import { loadAccountLists } from "@/app/app/data";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { withAccounts } from "@/lib/oauth/account-scope";
import { assertWithin, LimitReached, limitMessage, newsroomFrozenError } from "@/lib/billing/limits";
import { ckb, type Dict } from "@/lib/i18n/ckb";
import { captionProblems, isJpegPath, isKnownTarget, isOwnBlobUrl, isOwnPathname, youtubeOptionProblems, youtubeProblem, type Target, type YouTubeOptions } from "@/lib/merchant/caption";
import { clampAccounts } from "@/lib/merchant/accounts-policy";
import { carouselProblem, mediaOfPost, type PublishMedia } from "@/lib/merchant/carousel";
import { storyProblem, surfaceOf, type Surface } from "@/lib/merchant/story";
import { tiktokProblems } from "@/lib/merchant/tiktok-rules";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { tiktokMediaOrigin } from "@/lib/oauth/redirect-uri";
import { recordNewsPublish } from "@/lib/news/publish-record";
import { checkDraft } from "@/lib/news/rules";
import type { Role } from "@/lib/newsroom/roles";
import { publishToFacebookPage } from "@/lib/publishers/facebook";
import { isFbVideoFormat, type FbVideoFormat } from "@/lib/publishers/reel-rules";
import { publishToInstagram } from "@/lib/publishers/instagram";
import { sanitizeIgOptions, type IgPostOptions } from "@/lib/publishers/instagram-options";
import { parkInstagramContainer } from "@/lib/publishers/instagram-finish";
import { publishToYouTube } from "@/lib/publishers/youtube";
import { getTikTokPostContext, publishPhotoToTikTok, publishToTikTok } from "@/lib/publishers/tiktok";
import { tagPublishedPost } from "@/lib/shop/state";

const APP_ORIGIN = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || SHOP_ORIGIN;

/** The connection provider behind each publish target. */
const TARGET_PROVIDER = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM", TT: "TIKTOK", YT: "YOUTUBE" } as const satisfies Record<Target, string>;

export interface PublishInput {
  caption: string;
  targets: Target[];
  media?: PublishMedia;
  /**
   * A carousel / multi-media post: 2 to 10 pictures and/or videos, in order (Instagram carousel, Facebook post with several photos,
   * TikTok photo post). A list of one is the single post; a missing or empty list means the single `media` above, so every older caller
   * and stored post is unchanged. When both are sent the list wins. Facebook and TikTok take pictures only, YouTube one video,
   * and a story exactly one file: anything else is refused in words, never dropped.
   */
  mediaList?: PublishMedia[];
  /** Set when the post comes from the news desk; its result is recorded on the draft. */
  newsDraftId?: string;
  /** A shop product card: the published Facebook/Instagram post is tagged with it, so price questions get its card. */
  productId?: string;
  /**
   * The longest the Instagram part may take, in milliseconds. Only the autopilot sets it, because
   * it runs inside a background tick with a hard limit; a person's own post waits as it always did.
   */
  igDeadlineMs?: number;
  /** The title, description and privacy the person set for YouTube. Older scheduled posts have none and use the caption. */
  youtube?: YouTubeOptions;
  /**
   * The accounts to publish to, per platform, when the workspace has several (account ids as stored
   * on the connection). A platform without a list uses its default connection; TikTok takes one.
   */
  accounts?: Partial<Record<Target, string[]>>;
  /**
   * FEED (default; a missing value is FEED, so every older caller and stored post is unchanged) or STORY: a 24-hour Facebook / Instagram
   * Story with exactly one photo or video and no caption. Facebook and Instagram only; any other platform refuses it in words.
   */
  surface?: Surface;
  /**
   * What a video becomes on Facebook: AUTO (default; a missing value is AUTO) makes a Reel of a vertical 3-90 s video and a normal video
   * of anything else; REEL insists on a Reel (an error in words when the file cannot be one); VIDEO is always a normal video post.
   * Only Facebook feed videos read it; stories, photos, carousels and the other platforms ignore it.
   */
  fbVideo?: FbVideoFormat;
  /** The video was made by AI: Facebook's "AI-generated" label on a Reel. */
  aiGenerated?: boolean;
  /** Instagram only, one photo / Reel / Story: cover, collaborators, tags, alt text, AI label, location, trial Reel, audio name (instagram-options.ts). */
  igOptions?: IgPostOptions;
  tiktok?: {
    privacy: string | null;
    allowComment: boolean;
    allowDuet: boolean;
    allowStitch: boolean;
    commercial: boolean;
    yourBrand: boolean;
    branded: boolean;
    /** A photo post: TikTok adds recommended music (G-53). Left out = TikTok's own default (off). */
    autoAddMusic?: boolean;
    /** A video: the frame used as the cover, in milliseconds (G-54). */
    coverMs?: number;
  };
}

export interface PublishOutcome {
  target: Target;
  /** The account it went to, when one was chosen. */
  accountId?: string;
  /** Instagram: still processing; published automatically within minutes (src/lib/publishers/instagram-finish.ts). */
  pending?: boolean;
  accountName?: string;
  ok: boolean;
  url?: string;
  publishId?: string;
  /** The platform's id for the published post (Facebook, Instagram and YouTube). */
  externalId?: string;
  error?: string;
  /** Set to "STORY" when the result is a Story, so no screen reports it as a normal post. */
  surface?: "STORY";
  /** Facebook: set (to the Page id) when the video went out as a Reel. */
  reel?: string;
  /** YouTube: set when the video went out as a Short (vertical or square, up to 3 minutes); #Shorts was added to the description. */
  short?: boolean;
}

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata } });
}

/**
 * Publish one post to every selected platform. Each target succeeds or fails on
 * its own — a TikTok rejection never hides that Instagram went out. TikTok's
 * rules are re-checked here against a fresh creator_info call, never against
 * what the browser sent; publishToTikTok checks them a third time.
 *
 * The caller has already authenticated and checked the "publish" permission. `t` words the
 * errors; the cron route and the autopilot have no viewer, so they get Sorani.
 */
export async function publishForWorkspace(
  ws: { id: string; kind: "MERCHANT" | "NEWS"; role: Role },
  rawInput: PublishInput,
  t: Dict = ckb,
  /**
   * Server-side only (never from a request): `continuation` marks the later half of an autopilot story
   * that was spread over several Pages. Its results are added to the draft's, and the story is not counted twice.
   */
  opts: { continuation?: boolean } = {},
): Promise<PublishOutcome[] | { error: string }> {
  const m = t.actions.publish;
  const targets = [...new Set(rawInput.targets)];
  if (!targets.length) return { error: t.publish.blockPickTarget };
  // The surface comes from a browser or a stored post: anything but FEED / STORY is refused, never guessed.
  const surface = surfaceOf(rawInput.surface);
  if (!surface) return { error: m.unknownTarget };
  const story = surface === "STORY";
  // Like the surface, the Facebook video format comes from a browser or a stored post: an unknown value is refused, never guessed.
  if (rawInput.fbVideo !== undefined && !isFbVideoFormat(rawInput.fbVideo)) return { error: m.unknownTarget };
  // A Story on TikTok, YouTube or WhatsApp is refused with its own sentence, before the generic "unknown target" check.
  if (story) {
    // A list of several files is "more than one file" to the story rules; a list of one is that one file.
    const list = Array.isArray(rawInput.mediaList) ? rawInput.mediaList : [];
    const storyMedia = list.length > 1 ? list : list.length === 1 ? list[0] : rawInput.media;
    const problem = storyProblem(targets, storyMedia, rawInput.newsDraftId, m);
    if (problem) return { error: problem };
  }
  if (!targets.every(isKnownTarget)) return { error: m.unknownTarget };
  // The files of the post: the list when there is one, else the single media. From here `input.media` is the first file (so every
  // "is there a file" check below is unchanged) and `carousel` is the whole list when it holds two or more.
  const files = mediaOfPost(rawInput.media, rawInput.mediaList);
  if (!files.ok) return { error: files.problem === "tooMany" ? m.carouselTooMany : m.badFile };
  const items = files.items;
  const carousel = items.length >= 2 ? items : null;
  const carouselIssue = carouselProblem(targets, items, rawInput.newsDraftId, m);
  if (carouselIssue) return { error: carouselIssue };
  const input: PublishInput = { ...rawInput, media: items[0], mediaList: carousel ?? undefined };
  // A frozen newsroom may not post at all — not only drafts from the news desk.
  if (ws.kind === "NEWS") {
    const frozen = await newsroomFrozenError(ws.id, t.nr.news.actions);
    if (frozen) return { error: frozen };
  }
  if (input.newsDraftId) {
    try {
      await assertWithin(ws.id, "publish");
    } catch (e) {
      if (e instanceof LimitReached) return { error: limitMessage(e, t.nr.news.actions) };
      throw e;
    }
  }

  const typedCaption = input.caption.trim();
  if (!typedCaption && !input.media) return { error: t.publish.blockNeedContent };
  if ((targets.includes("IG") || targets.includes("TT")) && !input.media) {
    return { error: m.needMedia };
  }
  // youtubeProblem has a single, Sorani answer; the dictionary has the same sentence.
  if (youtubeProblem(targets, input.media)) return { error: t.publish.ytVideoOnly };
  // Every YouTube upload carries the person's own title, description, privacy and audience (YouTube API policy III.E.3.f, III.J.2.b).
  if (targets.includes("YT") && (!input.youtube || youtubeOptionProblems(input.youtube).length)) return { error: t.publish.blockYtOptions };
  // Every file of the post is one of this workspace's own (a list is checked item by item).
  for (const file of items) {
    if (!isOwnPathname(file.pathname, ws.id) || !/^https:\/\//.test(file.url)) {
      return { error: m.badFile };
    }
    // Our server downloads the YouTube video from this URL, so it must be one of this workspace's own Blob files.
    if (targets.includes("YT") && !isOwnBlobUrl(file.url, ws.id)) {
      return { error: m.badFile };
    }
    if (file.type === "IMAGE" && (targets.includes("IG") || targets.includes("TT")) && !isJpegPath(file.pathname)) {
      return { error: m.jpgOnly };
    }
  }

  // A news post is exactly what the editor typed — no source credit is
  // appended. The draft's source is used only to re-check it for copying.
  const caption = typedCaption;
  if (input.newsDraftId) {
    const draft = await db.newsDraft.findFirst({ where: { id: input.newsDraftId, tenantId: ws.id }, include: { item: true } });
    if (!draft) return { error: t.nr.news.actions.notFound };
    // The media is the draft's own card, or the auto-video made from it (src/lib/news/video.ts).
    const isCard = !!draft.cardPath && draft.cardPath === input.media?.pathname;
    const isVideo =
      !isCard &&
      input.media?.type === "VIDEO" &&
      (await db.newsVideo.count({ where: { tenantId: ws.id, draftId: draft.id, videoPath: input.media.pathname } })) > 0;
    if (!isCard && !isVideo) {
      return { error: m.cardChanged };
    }
    const copyProblem = checkDraft({ headline: "", body: typedCaption }, { title: draft.item.title, snippet: draft.item.snippet }, t.nr.news).find(
      (p) => p.code === "COPY",
    );
    if (copyProblem) return { error: copyProblem.message };
  }
  // A story sends no caption, so a long one is harmless.
  if (!story && captionProblems(caption, targets).length) return { error: t.publish.blockCaptionLong };

  // Which accounts each platform goes to: the chosen ones that are really this workspace's, or the default.
  const jobs: { target: Target; accountId?: string; accountName?: string }[] = [];
  const unknownAccount: PublishOutcome[] = [];
  let lists: Awaited<ReturnType<typeof loadAccountLists>> | null = null;
  for (const target of targets) {
    const asked = [...new Set((input.accounts?.[target] ?? []).filter((x): x is string => typeof x === "string" && !!x))];
    if (!asked.length) {
      // With several accounts on a platform nobody gets a post they did not pick (an older scheduled
      // post, or a request that skipped the composer): it fails and says why.
      lists ??= await loadAccountLists(ws.id);
      if (lists[TARGET_PROVIDER[target]].length > 1) {
        unknownAccount.push({ target, ok: false, error: t.publish.blockPickAccount });
        continue;
      }
      jobs.push({ target });
      continue;
    }
    const rows = await db.oAuthCredential.findMany({
      where: { tenantId: ws.id, provider: TARGET_PROVIDER[target], providerAccountId: { in: asked } },
      select: { providerAccountId: true, providerAccountName: true },
    });
    const known = asked.filter((id) => rows.some((r) => r.providerAccountId === id));
    if (!known.length) {
      unknownAccount.push({ target, ok: false, error: m.unknownTarget });
      continue;
    }
    // TikTok's own rules show one creator's settings per post: one account; the others are capped too.
    for (const id of clampAccounts(known, target)) {
      jobs.push({ target, accountId: id, accountName: rows.find((r) => r.providerAccountId === id)?.providerAccountName ?? undefined });
    }
  }

  const runOne = async (target: Target): Promise<PublishOutcome> => {
    if (target === "FB") {
      const r = await publishToFacebookPage(ws.id, {
        message: caption,
        mediaUrl: input.media?.url,
        mediaType: input.media?.type,
        ...(story ? { surface } : {}),
        ...(carousel ? { items: carousel.map((f) => ({ mediaUrl: f.url, mediaType: f.type })) } : {}),
        // A single feed video may become a Reel; the publisher looks at the file and decides (AUTO), or obeys the person's choice.
        ...(!story && !carousel && input.media?.type === "VIDEO" ? { videoFormat: input.fbVideo ?? "AUTO", aiGenerated: input.aiGenerated === true } : {}),
      });
      return { target, ok: r.ok, url: r.permalinkUrl, externalId: r.externalId, error: r.error, ...(r.reel ? { reel: r.reel } : {}) };
    }
    if (target === "IG") {
      const r = await publishToInstagram(
        ws.id,
        {
          caption,
          mediaUrl: input.media!.url,
          mediaType: input.media!.type,
          ...(story ? { surface } : {}),
          ...(carousel ? { items: carousel.map((f) => ({ mediaUrl: f.url, mediaType: f.type })) } : {}),
          ...(!carousel && sanitizeIgOptions(input.igOptions) ? { options: sanitizeIgOptions(input.igOptions) } : {}),
        },
        input.igDeadlineMs,
      );
      if (!r.ok && r.pending && (await parkInstagramContainer({ tenantId: ws.id, igUserId: r.pending.accountId, containerId: r.pending.containerId, draftId: input.newsDraftId }))) {
        return { target, ok: false, pending: true, error: m.igProcessing };
      }
      return { target, ok: r.ok, url: r.permalinkUrl, externalId: r.externalId, error: r.error };
    }
    if (target === "YT") {
      // publishToYouTube downloads the video from its public Blob URL, then uploads it.
      const yt = input.youtube!;
      const r = await publishToYouTube(ws.id, {
        title: yt.title.trim(),
        description: yt.description,
        privacy: yt.privacy!,
        madeForKids: yt.madeForKids!,
        videoUrl: input.media!.url,
        // Optional extras (G-57, G-58): sent only when someone chose them; paidPromotion is always sent (an explicit false by default).
        ...(yt.tags?.length ? { tags: yt.tags } : {}),
        ...(yt.categoryId ? { categoryId: yt.categoryId } : {}),
        ...(yt.defaultLanguage ? { defaultLanguage: yt.defaultLanguage } : {}),
        ...(yt.defaultAudioLanguage ? { defaultAudioLanguage: yt.defaultAudioLanguage } : {}),
        paidPromotion: yt.paidPromotion === true,
      });
      return { target, ok: r.ok, url: r.permalinkUrl, externalId: r.externalId, error: r.error, ...(r.short ? { short: true } : {}) };
    }
    // TikTok pulls the video from our verified domain, through the media proxy.
    const tt = input.tiktok;
    if (!tt) return { target, ok: false, error: m.ttNoSettings };
    const info = await getTikTokPostContext(ws.id);
    if ("error" in info) return { target, ok: false, error: info.error };
    const problems = tiktokProblems(
      { privacy: tt.privacy, commercial: tt.commercial, yourBrand: tt.yourBrand, branded: tt.branded, durationSec: carousel ? undefined : input.media!.durationSec },
      { privacyOptions: info.privacy_level_options ?? [], maxDurationSec: info.max_video_post_duration_sec },
    );
    if (problems.length) return { target, ok: false, error: m.ttIncomplete(problems.join(", ")) };
    const mediaUrl = `${tiktokMediaOrigin(APP_ORIGIN)}/m/${input.media!.pathname}`;
    // Several photos are one TikTok photo post, each pulled from our verified media origin; the first is the cover.
    if (carousel || input.media!.type === "IMAGE") {
      const r = await publishPhotoToTikTok(
        ws.id,
        carousel ? { caption, imageUrls: carousel.map((f) => `${tiktokMediaOrigin(APP_ORIGIN)}/m/${f.pathname}`) } : { caption, imageUrl: mediaUrl },
        {
          privacyLevel: tt.privacy!,
          disableComment: !tt.allowComment,
          brandOrganicToggle: tt.commercial && tt.yourBrand,
          brandContentToggle: tt.commercial && tt.branded,
          ...(tt.autoAddMusic !== undefined ? { autoAddMusic: tt.autoAddMusic } : {}),
        },
      );
      return { target, ok: r.ok, publishId: r.externalId, error: r.error };
    }
    const r = await publishToTikTok(
      ws.id,
      { title: caption, videoUrl: mediaUrl, durationSec: input.media!.durationSec },
      {
        privacyLevel: tt.privacy!,
        disableComment: !tt.allowComment,
        disableDuet: !tt.allowDuet,
        disableStitch: !tt.allowStitch,
        brandOrganicToggle: tt.commercial && tt.yourBrand,
        brandContentToggle: tt.commercial && tt.branded,
        ...(tt.coverMs !== undefined ? { coverMs: tt.coverMs } : {}),
      },
    );
    return { target, ok: r.ok, publishId: r.externalId, error: r.error };
  };

  const run = async (job: (typeof jobs)[number]): Promise<PublishOutcome> => {
    const outcome = job.accountId ? await withAccounts({ [TARGET_PROVIDER[job.target]]: job.accountId }, () => runOne(job.target)) : await runOne(job.target);
    return { ...outcome, ...(job.accountId ? { accountId: job.accountId, accountName: job.accountName } : {}) };
  };
  const settled = await Promise.allSettled(jobs.map(run));
  const results: PublishOutcome[] = [
    ...unknownAccount,
    ...settled.map((s, i): PublishOutcome =>
      s.status === "fulfilled"
        ? s.value
        : { target: jobs[i].target, accountId: jobs[i].accountId, accountName: jobs[i].accountName, ok: false, error: s.reason instanceof Error ? s.reason.message : t.common.error },
    ),
  ].map((r): PublishOutcome => (story ? { ...r, surface: "STORY" } : r));
  for (const r of results) {
    const meta: Prisma.InputJsonObject = {
      target: r.target,
      ...(r.accountId ? { accountId: r.accountId } : {}),
      ...(r.url ? { url: r.url } : {}),
      ...(r.publishId ? { publishId: r.publishId } : {}),
      ...(story ? { surface: "STORY" } : {}),
      // The Page id of a Reel: the 24-hour Reel limit (30 per Page) is counted from these rows.
      ...(r.reel ? { reel: r.reel } : {}),
      ...(r.short ? { short: true } : {}),
      ...(carousel ? { items: carousel.length } : {}),
      ...(r.error ? { error: r.error.slice(0, 500) } : {}),
    };
    // The posts already went out: an audit-log failure must never hide the results.
    try {
      // An Instagram video still being prepared is parked, not failed: it must not count as a failed post.
      if (!r.ok && r.pending) await audit(ws.id, "app.publish_pending", `Publishing to ${r.target} is still processing.`, meta);
      else await audit(ws.id, r.ok ? "app.publish" : "app.publish_failed", `${r.ok ? "Published" : "Failed to publish"} to ${r.target}.`, meta);
    } catch (e) {
      console.error("publish audit failed:", e instanceof Error ? e.message : "unknown error");
    }
  }
  if (input.newsDraftId) {
    try {
      await recordNewsPublish(ws.id, input.newsDraftId, results, { continuation: opts.continuation === true });
    } catch (e) {
      // The post already went out; a bookkeeping failure must not turn that into a reported failure.
      console.error("recordNewsPublish failed:", e instanceof Error ? e.message : "unknown error");
    }
  }
  // A story id is not a post people comment on, so a story is never tagged with a product.
  if (input.productId && !story) {
    for (const o of results) {
      if (o.ok && o.externalId && (o.target === "FB" || o.target === "IG")) {
        await tagPublishedPost(ws.id, o.target === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", o.externalId, input.productId, o.accountId).catch(() => {});
      }
    }
  }
  return results;
}
