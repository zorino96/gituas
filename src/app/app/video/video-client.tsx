"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { upload } from "@/lib/upload-client";

import { defaultVoice, type VideoKind, type VideoLang } from "@/lib/advideo/lang";
import type { VideoAutoPlan } from "@/lib/advideo/plan";
import { useLang, useT } from "@/lib/i18n/client";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { LANGS } from "@/lib/i18n/lang";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { cityLabel } from "@/lib/orders/cities";
import { PAWAN_VOICES, VOICE_NAMES } from "@/lib/voice/voices";
import { SaveMessage, SwitchRow, useSaver } from "../automation/shared";
import { createVideoAction, publishVideoAction, refreshPlanAction, removeRefAction, saveMarketNotesAction, saveVideoAutoAction, type VideoResult } from "./actions";
import type { AutoHold } from "./hold";
import { captionWithCredits, formatField, photosField, storyFormOf, storyTooShort as tooShort, type VideoFormat } from "./story-form";
import { CopyButton, DownloadLink } from "./story-actions";
import { StoryOptions } from "./story-options";
import { inZone } from "@/lib/time-zone";
import { useZone } from "../zone-context";

type Tier = "LITE" | "PRO";

export interface VideoJobView {
  id: string;
  tier: Tier;
  status: string;
  /** The language and kind the video was made in (missing: a Sorani ad, as every video made before they existed). */
  lang?: VideoLang;
  kind?: VideoKind;
  source: string;
  topic: string | null;
  productName: string | null;
  caption: string | null;
  videoUrl: string | null;
  error: string | null;
  createdAt: string;
  postedAt: string | null;
  /** The plan this video was made for, and what came of it. */
  objective: string | null;
  why: string | null;
  look: string | null;
  comments: number | null;
  orders: number | null;
  /** A story with real photographs: who took them and under which licence (missing: none). */
  credits?: { title: string; author: string | null; licence: string; page: string }[];
  /** The owner switched the Wikimedia Commons photographs off for this story. */
  noPhotos?: boolean;
  /** The story was asked for as fiction (told as fiction, no real photographs). */
  fiction?: boolean;
  /** What a story is about: the real case or event it tells (chosen by the owner's words or by Gituas), or a fiction's title (missing: none). */
  subject?: string | null;
  /** The English Wikipedia article the case was told from (only a real case has one). */
  subjectUrl?: string | null;
  /** Gituas chose the case itself, because the idea named none. */
  subjectChosen?: boolean;
  /** The story was told from the owner's own text (no article): the card says so. */
  ownText?: boolean;
  /** The story was told from memory (its Wikipedia article could not be read): the card says so, and there is no source link. */
  fromMemory?: boolean;
  /** The story is about a very recent case (it may name people who are still alive): the card says to check every fact. */
  recent?: boolean;
  /** This story was meant to be posted by itself and waited as a draft instead (told from memory, very recent, or an invented story nobody asked for): why, in the owner's words. */
  waited?: string;
  /** The story was made wide 16:9 (for YouTube); missing: vertical 9:16, as every video was. */
  format?: "wide";
}

export interface RefView {
  pathname: string;
  url: string;
  kind: "image" | "video";
  name: string;
  size: number;
}

export interface PlanView {
  objective: string;
  why: string;
  format: string;
  priceMode: "engagement" | "conversion";
  cta: "whatsapp" | "dm" | "comment";
  urgent: boolean;
  product: string | null;
  boost: { worth: boolean; cities: string[]; note: string };
  source: "model" | "rules";
}

interface Props {
  storeId: string;
  stores: { id: string; name: string }[];
  canFb: boolean;
  canIg: boolean;
  products: { id: string; name: string; hasPhoto: boolean }[];
  allowances: Record<Tier, { limit: number; used: number; left: number }>;
  /** `lang` is the store's video language (missing: Sorani). */
  auto: { mode: string; tier: Tier; hour: number; lang?: VideoLang };
  /** The daily video's own plan (what the owner asked the chat for), or null: the daily video follows the page as it always did. */
  dailyPlan?: VideoAutoPlan | null;
  /** Why the daily video has made nothing today, when it is late (missing or null: nothing holds it). */
  autoHold?: AutoHold | null;
  /** The names of the connected sides Meta refuses. */
  refused?: string;
  /** What the form opens on: the store's video language, and a story for a page that grows or earns from its content (missing: a Sorani ad). */
  defaultLang?: VideoLang;
  defaultKind?: VideoKind;
  jobs: VideoJobView[];
  /** Set when there are more videos than the ones listed. */
  older?: { total: number; href: string | null } | null;
  configure: boolean;
  workspaceId: string;
  /** The paid-failure fence (limits.ts): videos that failed today after their voice was paid, and how many stop the day. */
  today: { used: number; max: number };
  /** How much of the AI allowance is used, 0 to 100. */
  aiPercent: number;
  /** The allowance's part for smart replies and videos is used up: from here on they come out of the top-up balance. */
  aiPartUsed?: boolean;
  /** A paid AI plan: there is no monthly count of videos, `allowances[tier].left` is what the AI credit still pays for. */
  byCredit?: boolean;
  /** With `byCredit`: about how many STORIES the AI credit still pays for (a story costs about twice an ad). Null or missing: not read. */
  storyLeft?: number | null;
  refs: RefView[];
  refLimits: { images: number; videos: number; imageMb: number; videoMb: number };
  plan: PlanView | null;
  notes: string;
  /** True only while Google's review keeps every YouTube upload Private (coming-soon "youtube_public"). */
  ytPrivate?: boolean;
}

/** Statuses in which something is still going on: the page refreshes itself. */
const BUSY = ["QUEUED", "READY", "RENDERING", "POSTING"];

/** The language control of a video, each language named in itself (also used by the daily video card). */
function LangControl({ value, onChange, label, disabled }: { value: VideoLang; onChange: (l: VideoLang) => void; label: string; disabled?: boolean }) {
  return (
    <div className="gm-seg" role="group" aria-label={label}>
      {LANGS.map((l) => (
        <button key={l.lang} type="button" aria-pressed={value === l.lang} disabled={disabled} onClick={() => onChange(l.lang)}>
          {l.label}
        </button>
      ))}
    </div>
  );
}

const AD_TOPIC_MAX = 300;
const STORY_TOPIC_MAX = 1200;

export function VideoClient({ storeId, stores, canFb, canIg, products, allowances, auto, dailyPlan, autoHold, defaultLang = "ckb", defaultKind = "ad", jobs, configure, workspaceId, today, aiPercent, aiPartUsed = false, byCredit = false, storyLeft = null, refs, refLimits, plan, notes, ytPrivate = false, older = null, refused }: Props) {
  const router = useRouter();
  const t = useT();
  const v = t.video;
  const ai = t.publish.ai;
  const lang = useLang();
  const uid = useId();
  // Start on a tier the plan has and that still has videos in it (a plan with Opus has no Haiku videos).
  const [tier, setTier] = useState<Tier>(
    (["LITE", "PRO"] as Tier[]).find((x) => allowances[x].left > 0) ?? (["LITE", "PRO"] as Tier[]).find((x) => allowances[x].limit > 0) ?? "LITE",
  );
  const [productId, setProductId] = useState("");
  const [topic, setTopic] = useState("");
  // Gituas reviews the idea against the brand first (the same switch as in the composer). A story's review is its own switch and starts OFF:
  // the owner's words go through exactly as typed unless the owner asks Gituas to read the page and rewrite the idea first.
  const [review, setReview] = useState(true);
  const [storyReview, setStoryReview] = useState(false);
  const [videoLang, setVideoLang] = useState<VideoLang>(defaultLang);
  const [kind, setKind] = useState<VideoKind>(defaultKind);
  const [voice, setVoice] = useState(defaultVoice(defaultLang, defaultKind));
  const [publish, setPublish] = useState(false);
  // Real photographs from Wikimedia Commons behind a true story (on unless the owner switches them off).
  const [photos, setPhotos] = useState(true);
  // The shape of a story: vertical 9:16 for Reels (the default) or wide 16:9 for YouTube. An ad is always vertical and sends none.
  const [format, setFormat] = useState<VideoFormat>("vertical");
  const [fb, setFb] = useState(canFb);
  const [ig, setIg] = useState(canIg);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  // While a video is being made the list keeps itself up to date.
  const busy = jobs.some((j) => BUSY.includes(j.status));
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(timer);
  }, [busy, router]);

  const left = allowances[tier];
  const targets = [...(fb && canFb ? ["FB"] : []), ...(ig && canIg ? ["IG"] : [])];
  // A story, in any video language, is a short documentary about one real documented case (the one the idea names, or one Gituas chooses), or,
  // when the idea says fiction, an invented story. The switch for the photographs is only for a real case.
  const form = storyFormOf(kind, topic);
  const { story, realStory } = form;
  // With no count, what is left while a story is chosen is what the credit pays for as stories.
  const canMake = byCredit && story && storyLeft !== null ? Math.min(left.left, storyLeft) : left.left;
  // What is said about the videos left: never "N of M" where the AI credit is the only limit.
  const leftText = left.limit <= 0 ? v.noneLeft : !byCredit ? v.left(left.left, left.limit) : canMake > 0 ? v.leftCredit(canMake) : v.noneLeftCredit;
  const storyTooShort = story && tooShort(topic);

  // The voices differ by language (Kurdish voices for Sorani, a male or a female voice for the others), so a new language starts on its default.
  function changeLang(next: VideoLang) {
    setVideoLang(next);
    setVoice(defaultVoice(next, kind));
  }

  // A voice nobody changed follows the kind (a story is told by another default voice than an ad is read by); a chosen one stays.
  function changeKind(next: VideoKind) {
    if (voice === defaultVoice(videoLang, kind)) setVoice(defaultVoice(videoLang, next));
    setKind(next);
  }

  function create() {
    setNote(null);
    start(async () => {
      // A story has no product; its review (the page and its earlier videos) is its own switch. The language and kind are always the ones the form shows.
      const r = await createVideoAction(storeId, { tier, topic, productId: story ? null : productId || null, voice, publish, targets, review: story ? storyReview : review, lang: videoLang, kind, ...photosField(form, photos), ...formatField(form, format) });
      if (r.ok) {
        // A review that rewrote the idea says so ("Reviewed: ..."); one that had nothing to read says that, neutrally; neither is claimed otherwise.
        setNote({ ok: true, text: r.reviewed ? `${v.created} ${ai.reviewedNote(r.reviewed.summary)}` : r.reviewSkipped ? `${v.created} ${r.reviewSkipped.summary}` : v.created });
        setTopic("");
        router.refresh();
      } else {
        setNote({ ok: false, text: r.error });
      }
    });
  }

  // The free plan has no videos: say so and point at the plans, instead of a form that cannot be used.
  if (allowances.LITE.limit === 0 && allowances.PRO.limit === 0) {
    return (
      <div>
        <h2 className="gm-title kufi">{v.title}</h2>
        <p className="gm-sub">{v.sub}</p>
        <div className="gm-empty">
          <b className="kufi">{v.paidOnly}</b>
          <p style={{ marginTop: 12 }}>
            <Link href="/app/billing" className="gm-btn">
              {v.seePlans}
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h2 className="gm-title kufi">{v.title}</h2>
      <p className="gm-sub">{v.sub}</p>

      {stores.length > 1 && (
        <select className="gm-input" aria-label="store" style={{ marginBottom: 12 }} value={storeId} onChange={(e) => router.push(`/app/video?store=${encodeURIComponent(e.target.value)}`)}>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      <PlanCard storeId={storeId} plan={plan} notes={notes} />

      <p className="gm-sec">{v.makeSec}</p>
      <div className="gm-card gm-stack">
        <div className="gm-field">
          <label>{v.tierLabel}</label>
          <div className="gm-seg" role="group" aria-label={v.tierLabel}>
            {allowances.LITE.limit > 0 && (
              <button type="button" aria-pressed={tier === "LITE"} onClick={() => setTier("LITE")}>
                {v.lite}
              </button>
            )}
            {allowances.PRO.limit > 0 && (
              <button type="button" aria-pressed={tier === "PRO"} onClick={() => setTier("PRO")}>
                {v.pro}
              </button>
            )}
          </div>
          <p className="gm-hint">
            {tier === "LITE" ? v.liteHint : v.proHint} · {leftText}{today.used >= today.max ? ` · ${v.fenced}` : ""}
          </p>
          <p className="gm-hint">{aiPartUsed ? v.aiAllowanceDone : v.aiAllowance(aiPercent)}</p>
        </div>

        <div className="gm-field">
          <label>{v.kindLabel}</label>
          <div className="gm-seg" role="group" aria-label={v.kindLabel}>
            <button type="button" aria-pressed={!story} onClick={() => changeKind("ad")}>
              {v.kindAd}
            </button>
            <button type="button" aria-pressed={story} onClick={() => changeKind("story")}>
              {v.kindStory}
            </button>
          </div>
          <p className="gm-hint">{story ? v.kindStoryHint : v.kindAdHint}</p>
        </div>

        <div className="gm-field">
          <label>{v.langLabel}</label>
          <LangControl value={videoLang} onChange={changeLang} label={v.langLabel} />
          <p className="gm-hint">{v.langHint}</p>
        </div>

        {!story && (
          <div className="gm-field">
            <label htmlFor={`${uid}-product`}>{v.productLabel}</label>
            <select id={`${uid}-product`} className="gm-input" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">{v.aiChooses}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.hasPhoto ? "" : ` (${v.noPhoto})`}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="gm-field">
          <label htmlFor={`${uid}-topic`}>{story ? v.storyTopicLabel : v.topicLabel}</label>
          <textarea
            id={`${uid}-topic`}
            className="gm-textarea"
            dir="auto"
            style={{ minHeight: story ? 180 : 84 }}
            value={topic}
            maxLength={story ? STORY_TOPIC_MAX : AD_TOPIC_MAX}
            placeholder={story ? v.storyTopicPlaceholder : v.topicPlaceholder}
            onChange={(e) => setTopic(e.target.value)}
          />
          <label className="gm-row" style={{ alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={story ? storyReview : review}
              disabled={pending}
              onChange={(e) => (story ? setStoryReview(e.target.checked) : setReview(e.target.checked))}
              style={{ marginTop: 4 }}
            />
            <span>
              <b>{ai.reviewLabel}</b>
              <br />
              <span className="gm-hint">{story ? v.storyReviewHelp : ai.reviewHelp}</span>
            </span>
          </label>
        </div>

        <div className="gm-field">
          <label htmlFor={`${uid}-voice`}>{v.voiceLabel}</label>
          <select id={`${uid}-voice`} className="gm-input" value={voice} onChange={(e) => setVoice(e.target.value)}>
            {videoLang === "ckb" ? (
              PAWAN_VOICES.map((name) => (
                <option key={name} value={name}>
                  {lang === "en" ? VOICE_NAMES[name].en : VOICE_NAMES[name].ku}
                </option>
              ))
            ) : (
              <>
                <option value="male">{v.voiceMale}</option>
                <option value="female">{v.voiceFemale}</option>
              </>
            )}
          </select>
        </div>

        <StoryOptions form={form} photos={photos} disabled={pending} onToggle={() => setPhotos((x) => !x)} format={format} onFormat={setFormat} />

        {(canFb || canIg) && (
          <>
            <SwitchRow label={v.publishWhenReady} hint={realStory ? v.storyReadFirst : undefined} checked={publish} disabled={pending} onToggle={() => setPublish((x) => !x)} />
            {publish && (
              <div className="gm-chips" role="group" aria-label={v.targetsLabel}>
                {canFb && (
                  <button type="button" className="gm-chip" aria-pressed={fb} onClick={() => setFb((x) => !x)}>
                    Facebook
                  </button>
                )}
                {canIg && (
                  <button type="button" className="gm-chip" aria-pressed={ig} onClick={() => setIg((x) => !x)}>
                    Instagram
                  </button>
                )}
              </div>
            )}
          </>
        )}

        <div>
          <button type="button" className="gm-btn" disabled={pending || canMake < 1 || today.used >= today.max || (publish && !targets.length) || storyTooShort} onClick={create}>
            {v.create}
          </button>
          {note && <p className={note.ok ? "gm-ok" : "gm-err"}>{note.text}</p>}
        </div>
      </div>

      <RefsCard storeId={storeId} workspaceId={workspaceId} refs={refs} limits={refLimits} />

      {configure && <AutoCard storeId={storeId} auto={auto} plan={dailyPlan ?? null} hold={autoHold ?? null} refused={refused} allowances={allowances} canPublish={canFb || canIg} ytPrivate={ytPrivate} />}

      <p className="gm-sec">{v.listSec}</p>
      {jobs.length === 0 ? (
        <div className="gm-empty">
          <b className="kufi">{v.empty}</b>
        </div>
      ) : (
        <div className="gm-stack">
          {jobs.map((j) => (
            <JobCard key={j.id} job={j} canFb={canFb} canIg={canIg} />
          ))}
        </div>
      )}
      {older ? (
        <div style={{ margin: "8px 0" }}>
          <p className="gm-hint">{SCREENS_FIX_WORDS[lang].videosShown(t.fmt.num(jobs.length), t.fmt.num(older.total))}</p>
          {older.href ? <Link className="gm-btn quiet small" href={older.href} scroll={false}>{SCREENS_FIX_WORDS[lang].videosMore}</Link> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Today's plan: what kind of video matters now and why, boost advice, and the owner's notes about the market. */
function PlanCard({ storeId, plan, notes }: { storeId: string; plan: PlanView | null; notes: string }) {
  const router = useRouter();
  const v = useT().video;
  const lang = useLang();
  const [text, setText] = useState(notes);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  function run(fn: () => Promise<VideoResult>) {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (r.ok) router.refresh();
      else setErr(r.error);
    });
  }

  return (
    <>
      <p className="gm-sec">{v.planSec}</p>
      <div className="gm-card gm-stack">
        <p className="gm-hint" style={{ marginTop: 0 }}>
          {v.planSub}
        </p>
        {plan ? (
          <>
            <div className="gm-chips">
              <span className="gm-badge">{v.objectives[plan.objective] ?? plan.objective}</span>
              {plan.urgent && <span className="gm-badge warn">{v.planUrgent}</span>}
              <span className="gm-badge ghost">{v.planBy[plan.source]}</span>
            </div>
            <p className="gm-text">{plan.why}</p>
            <p className="gm-hint">
              {v.planProduct}: {plan.product ?? v.planShop} · {v.planFormat}: {v.formats[plan.format] ?? plan.format.replace(/_/g, " ")}
            </p>
            <p className="gm-hint">
              {v.planPrice}: {v.priceModes[plan.priceMode]} · {v.planCta}: {v.ctas[plan.cta]}
            </p>
            <div>
              <b className="kufi">{v.boostSec}</b>
              <p className="gm-text" style={{ marginBottom: 4 }}>
                {plan.boost.worth ? v.boostYes : v.boostNo}
                {plan.boost.note ? ` ${plan.boost.note}` : ""}
              </p>
              {plan.boost.cities.length > 0 && (
                <p className="gm-hint" style={{ marginTop: 0 }}>
                  {v.boostCities}: {plan.boost.cities.map((c) => cityLabel(c, lang)).join("، ")}
                </p>
              )}
            </div>
          </>
        ) : (
          <p className="gm-hint">{v.planNone}</p>
        )}
        <div>
          <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => run(() => refreshPlanAction(storeId))}>
            {pending ? v.planThinking : plan ? v.planRemake : v.planMake}
          </button>
        </div>

        <div className="gm-field">
          <label>{v.notesSec}</label>
          <textarea className="gm-textarea" style={{ minHeight: 84 }} value={text} maxLength={800} placeholder={v.notesPlaceholder} onChange={(e) => setText(e.target.value)} />
          <p className="gm-hint">{v.notesHelp}</p>
        </div>
        <div>
          <button type="button" className="gm-btn small" disabled={pending || text.trim() === notes.trim()} onClick={() => run(() => saveMarketNotesAction(storeId, text))}>
            {v.notesSave}
          </button>
          {err && <p className="gm-err">{err}</p>}
        </div>
      </div>
    </>
  );
}

const MB = 1024 * 1024;
/** Some systems give a clip no type: the file's ending says what it is. */
const MIME_BY_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime" };
const mimeOf = (f: File) => (f.type && f.type in MIME_BY_EXT_REVERSE ? f.type : MIME_BY_EXT[f.name.split(".").pop()?.toLowerCase() ?? ""] ?? f.type);
const REF_TYPES: Record<string, { kind: "image" | "video"; ext: string }> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/webp": { kind: "image", ext: "webp" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/quicktime": { kind: "video", ext: "mov" },
};
const MIME_BY_EXT_REVERSE: Record<string, true> = Object.fromEntries(Object.keys(REF_TYPES).map((k) => [k, true]));

/** The owner's reference pictures and clips: the AI studies the pictures, the video shows both. */
function RefsCard({ storeId, workspaceId, refs, limits }: { storeId: string; workspaceId: string; refs: RefView[]; limits: Props["refLimits"] }) {
  const router = useRouter();
  const v = useT().video;
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const images = refs.filter((r) => r.kind === "image");
  const videos = refs.filter((r) => r.kind === "video");
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  async function add(files: File[]) {
    setErr(null);
    setBusy(true);
    let nImages = images.length;
    let nVideos = videos.length;
    try {
      for (const file of files) {
        const mime = mimeOf(file);
        const type = REF_TYPES[mime];
        if (!type) {
          setErr(v.refBadType);
          continue;
        }
        const max = type.kind === "image" ? limits.imageMb : limits.videoMb;
        if (file.size > max * MB) {
          setErr(v.refTooBig(max));
          continue;
        }
        if (type.kind === "image" ? nImages >= limits.images : nVideos >= limits.videos) {
          setErr(v.refFull);
          continue;
        }
        try {
          await upload(`merchant/${workspaceId}/advideo-ref/${storeId}/${Date.now()}.${type.ext}`, file, {
            access: "public",
            handleUploadUrl: "/api/app/upload",
            contentType: mime,
            multipart: file.size > 20 * MB,
          });
          if (type.kind === "image") nImages++;
          else nVideos++;
        } catch {
          setErr(v.refFailed);
        }
      }
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  function remove(pathname: string) {
    setErr(null);
    start(async () => {
      const r = await removeRefAction(storeId, pathname);
      if (r.ok) router.refresh();
      else setErr(r.error);
    });
  }

  return (
    <>
      <p className="gm-sec">{v.refSec}</p>
      <div className="gm-card gm-stack">
        <p className="gm-hint" style={{ marginTop: 0 }}>
          {v.refSub}
        </p>
        {refs.length === 0 ? (
          <p className="gm-hint">{v.refEmpty}</p>
        ) : (
          <div className="gm-stack">
            {refs.map((r) => (
              <div key={r.pathname} className="gm-row">
                {r.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="gm-thumb" src={r.url} alt="" />
                ) : (
                  <video className="gm-thumb" src={r.url} muted playsInline preload="metadata" />
                )}
                <span className="gm-hint gm-ltr" style={{ margin: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {r.name} · {(r.size / MB).toFixed(1)} MB
                </span>
                <button type="button" className="gm-btn danger small" disabled={pending || busy} onClick={() => remove(r.pathname)}>
                  {v.refRemove}
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="gm-hint" style={{ marginTop: 0 }}>
          {v.refCount(images.length, limits.images, videos.length, limits.videos)}
        </p>
        <div className="gm-row" style={{ flexWrap: "wrap" }}>
          <button type="button" className="gm-btn quiet small" disabled={busy || images.length >= limits.images} onClick={() => imageInput.current?.click()}>
            {busy ? v.refUploading : v.refAddImage}
          </button>
          <input
            ref={imageInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void add(files);
            }}
          />
          <button type="button" className="gm-btn quiet small" disabled={busy || videos.length >= limits.videos} onClick={() => videoInput.current?.click()}>
            {busy ? v.refUploading : v.refAddVideo}
          </button>
          <input
            ref={videoInput}
            type="file"
            accept="video/mp4,video/quicktime"
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void add(files);
            }}
          />
        </div>
        <p className="gm-hint" style={{ marginTop: 0 }}>
          {v.refRights}
        </p>
        {err && <p className="gm-err">{err}</p>}
      </div>
    </>
  );
}

/** The idea of the daily plan as the owner wrote it, cut for a line (the plan itself keeps every word). */
const routineIdea = (text: string): string => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > 160 ? `${chars.slice(0, 160).join("")}…` : chars.join("");
};

/**
 * The daily video's own plan as plain words, when the owner has one (they asked the chat for it): when it runs, what kind of video, the idea in
 * their words, whether their words go through exactly, and where it is posted. With a way to switch the daily video off, and to remove the plan
 * (the daily video then goes back to the usual one the page decides). Where it is posted is only what the daily video really does: the plan's
 * platforms count when it posts by itself, otherwise it only keeps the video for the owner to read.
 */
function RoutineLine({ storeId, plan, mode, saved, onOff, ytPrivate }: { storeId: string; plan: VideoAutoPlan; mode: string; saved: Props["auto"]; onOff: () => void; ytPrivate: boolean }) {
  const t = useT();
  const v = t.video;
  const pub = t.publish;
  const zone = useZone();
  const { pending, message, run } = useSaver();
  const names = { FB: "Facebook", IG: "Instagram", YT: "YouTube" } as const;
  const posts = mode === "PUBLISH" && plan.targets.length > 0;
  const story = plan.kind === "story";
  const parts = [
    inZone(v.routineEvery(`${String(saved.hour).padStart(2, "0")}:00`), zone, t),
    `${story ? v.kindStory : v.kindAd}${story && plan.format === "wide" ? ` ${v.wideBadge}` : ""}`,
  ];
  return (
    <div className="gm-field" role="group" aria-label={v.routineSec}>
      <label>{v.routineSec}</label>
      <p className="gm-text" style={{ margin: 0 }}>
        {parts.join(" · ")}
      </p>
      <p className="gm-text" style={{ margin: 0 }}>
        {v.routineIdea}: <bdi>{plan.brief ? `«${routineIdea(plan.brief)}»` : v.routineUsual}</bdi>
      </p>
      <p className="gm-hint" style={{ margin: 0 }}>
        {plan.review ? v.routineReviewed : v.routineExact}
        {story && !plan.photos ? ` · ${v.routineNoPhotos}` : ""}
        {" · "}
        {v.routineWhere}: {posts ? plan.targets.map((x) => names[x]).join(" + ") : v.routineNowhere}
        {posts && plan.youtube ? ` · YouTube: ${pub.ytPrivacyOptions[plan.youtube.privacy]}` : ""}
      </p>
      {mode === "OFF" && <p className="gm-hint" style={{ margin: 0 }}>{v.routineIsOff}</p>}
      {posts && ytPrivate && plan.targets.includes("YT") && <p className="gm-hint" style={{ margin: 0 }}>{pub.ytPrivate}</p>}
      <div className="gm-row" style={{ flexWrap: "wrap", marginTop: 8 }}>
        {mode !== "OFF" && (
          <button type="button" className="gm-btn small" disabled={pending} onClick={() => run(() => saveVideoAutoAction(storeId, { mode: "OFF", tier: saved.tier, hour: saved.hour }), onOff)}>
            {v.routineSwitchOff}
          </button>
        )}
        <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => run(() => saveVideoAutoAction(storeId, { tier: saved.tier, hour: saved.hour, plan: null }))}>
          {v.routineRemove}
        </button>
      </div>
      <SaveMessage message={message} />
    </div>
  );
}

function AutoCard({ storeId, auto, plan, hold, refused, allowances, canPublish, ytPrivate }: { storeId: string; auto: Props["auto"]; plan: VideoAutoPlan | null; hold: AutoHold | null; refused?: string; allowances: Props["allowances"]; canPublish: boolean; ytPrivate: boolean }) {
  const t = useT();
  const bot = BOT_FIX[useLang()];
  const v = t.video;
  const zone = useZone();
  const { pending, message, run } = useSaver();
  const [mode, setMode] = useState(auto.mode);
  // The tier follows the plan: a plan with Opus videos has no Haiku ones, and the others the other way round.
  const [tier, setTier] = useState<Tier>(allowances[auto.tier].limit > 0 ? auto.tier : allowances.PRO.limit > 0 ? "PRO" : "LITE");
  const [hour, setHour] = useState(auto.hour);
  const [videoLang, setVideoLang] = useState<VideoLang>(auto.lang ?? "ckb");
  return (
    <>
      <p className="gm-sec">{v.autoSec}</p>
      <div className="gm-card gm-stack">
        <p className="gm-hint" style={{ marginTop: 0 }}>
          {v.autoSub}
        </p>
        {plan && <RoutineLine storeId={storeId} plan={plan} mode={mode} saved={auto} onOff={() => setMode("OFF")} ytPrivate={ytPrivate} />}
        {hold && (
          <p className="gm-note warn" role="status">
            {hold === "paused" && refused ? bot.videoWaits(refused) : v.autoHold[hold]}
          </p>
        )}
        {refused && hold !== "paused" && auto.mode !== "OFF" && <p className="gm-note warn">{bot.videoSkips(refused)}</p>}
        <div className="gm-seg" role="group" aria-label={v.autoSec}>
          <button type="button" aria-pressed={mode === "OFF"} onClick={() => setMode("OFF")}>
            {v.autoOff}
          </button>
          <button type="button" aria-pressed={mode === "DRAFT"} onClick={() => setMode("DRAFT")}>
            {v.autoDraft}
          </button>
          {canPublish && (
            <button type="button" aria-pressed={mode === "PUBLISH"} onClick={() => setMode("PUBLISH")}>
              {v.autoPublish}
            </button>
          )}
        </div>
        <div className="gm-field">
          <label>{v.langLabel}</label>
          <LangControl value={videoLang} onChange={setVideoLang} label={v.langLabel} disabled={pending} />
          <p className="gm-hint">{v.autoLangHint}</p>
        </div>
        {mode !== "OFF" && (
          <div className="gm-row" style={{ flexWrap: "wrap" }}>
            <div className="gm-seg" role="group" aria-label={v.tierLabel}>
              <button type="button" aria-pressed={tier === "LITE"} disabled={allowances.LITE.limit === 0} onClick={() => setTier("LITE")}>
                {v.lite}
              </button>
              <button type="button" aria-pressed={tier === "PRO"} disabled={allowances.PRO.limit === 0} onClick={() => setTier("PRO")}>
                {v.pro}
              </button>
            </div>
            <label className="gm-hint" style={{ margin: 0 }}>
              {inZone(v.autoHour, zone, t)}{" "}
              <select className="gm-input gm-ltr" style={{ width: 96, display: "inline-block" }} value={hour} onChange={(e) => setHour(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div>
          <button type="button" className="gm-btn" disabled={pending} onClick={() => run(() => saveVideoAutoAction(storeId, { mode, tier, hour, lang: videoLang }))}>
            {v.autoSave}
          </button>
          <SaveMessage message={message} />
        </div>
      </div>
    </>
  );
}

/** The credits link only to a file's page on Wikimedia Commons (a stored address is never trusted to be anything else). */
const COMMONS_PAGE = /^https:\/\/commons\.wikimedia\.org\//;
/** A story's source links only to an article on English Wikipedia. */
const WIKIPEDIA_PAGE = /^https:\/\/en\.wikipedia\.org\/wiki\//;

/** A story's idea can run to 1200 characters (an ad's to 300): the card shows the beginning of a long one. */
const shortTopic = (text: string): string => {
  const chars = Array.from(text);
  return chars.length > AD_TOPIC_MAX ? `${chars.slice(0, AD_TOPIC_MAX).join("")}…` : text;
};

function JobCard({ job, canFb, canIg }: { job: VideoJobView; canFb: boolean; canIg: boolean }) {
  const router = useRouter();
  const v = useT().video;
  const wide = job.format === "wide";
  const [fb, setFb] = useState(canFb);
  const [ig, setIg] = useState(canIg);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const targets = [...(fb && canFb ? ["FB"] : []), ...(ig && canIg ? ["IG"] : [])];
  const label = (v.status as Record<string, string>)[job.status] ?? job.status;
  const tone = job.status === "FAILED" ? "warn" : job.status === "RENDERED" || job.status === "POSTED" ? "" : "ghost";

  function post() {
    setErr(null);
    start(async () => {
      const r = await publishVideoAction(job.id, targets);
      if (r.ok) router.refresh();
      else setErr(r.error);
    });
  }

  return (
    <div className="gm-card">
      <div className="gm-between" style={{ alignItems: "flex-start" }}>
        <div>
          <div className="gm-chips">
            <span className={`gm-badge ${tone}`}>{label}</span>
            <span className="gm-badge ghost">{job.tier === "PRO" ? v.pro : v.lite}</span>
            <span className="gm-badge ghost">{job.kind === "story" ? v.kindStory : v.kindAd}</span>
            <span className="gm-badge ghost">{LANGS.find((l) => l.lang === (job.lang ?? "ckb"))?.label}</span>
            {job.source === "AUTO" && <span className="gm-badge ghost">{v.auto}</span>}
            {job.fiction && <span className="gm-badge ghost">{v.fictionBadge}</span>}
            {job.noPhotos && <span className="gm-badge ghost">{v.noPhotosBadge}</span>}
            {wide && <span className="gm-badge ghost">{v.wideBadge}</span>}
          </div>
          <p className="gm-hint" style={{ marginTop: 8 }}>
            {job.createdAt.slice(0, 10)}
            {job.productName ? ` · ${job.productName}` : ""}
            {job.topic ? ` · ${shortTopic(job.topic)}` : ""}
          </p>
          {job.objective && (
            <p className="gm-hint" style={{ marginTop: 4 }}>
              {v.objectives[job.objective] ?? job.objective}
              {job.why ? ` — ${job.why}` : ""}
            </p>
          )}
          {job.look && (
            <p className="gm-hint gm-ltr" style={{ marginTop: 4 }}>
              {v.jobLook}: {job.look}
            </p>
          )}
          {job.comments !== null && job.orders !== null && (
            <p className="gm-hint" style={{ marginTop: 4 }}>
              {v.resultComments(job.comments)} · {v.resultOrders(job.orders)}
            </p>
          )}
        </div>
      </div>

      {job.videoUrl && (
        <div style={{ marginTop: 12 }}>
          <video src={job.videoUrl} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: wide ? 480 : 280, aspectRatio: wide ? "16 / 9" : "9 / 16", borderRadius: 14, background: "var(--media)" }} />
        </div>
      )}
      {job.caption && job.status !== "QUEUED" && <p className="gm-text" style={{ marginTop: 12 }}>{job.caption}</p>}
      {job.kind === "story" && job.subject && (
        <p className="gm-hint" style={{ marginTop: 8, marginBottom: 0 }}>
          {v.subjectLine}: <b><bdi>{job.subject}</bdi></b>
          {job.subjectUrl && WIKIPEDIA_PAGE.test(job.subjectUrl) && (
            <>
              {" · "}
              <a className="gm-link" href={job.subjectUrl} target="_blank" rel="noreferrer">
                {v.sourceWikipedia}
              </a>
            </>
          )}
          {job.ownText && ` · ${v.sourceOwnText}`}
          {job.subjectChosen && ` · ${v.subjectChosenNote}`}
        </p>
      )}
      {job.kind === "story" && job.subject && job.fromMemory && <p className="gm-note warn" style={{ marginTop: 8, marginBottom: 0 }}>{v.fromMemoryNote}</p>}
      {job.kind === "story" && job.subject && job.recent && <p className="gm-note warn" style={{ marginTop: 8, marginBottom: 0 }}>{v.recentNote}</p>}
      {job.kind === "story" && job.waited && job.status === "RENDERED" && <p className="gm-note" style={{ marginTop: 8, marginBottom: 0 }}>{job.waited}</p>}
      {job.credits && job.credits.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <p className="gm-hint" style={{ margin: 0 }}>
            {v.photosLine}
          </p>
          <details>
            <summary className="gm-hint" style={{ cursor: "pointer" }}>
              {v.photoCredits}
            </summary>
            <ul className="gm-hint gm-ltr" style={{ margin: "4px 0 0", paddingInlineStart: 18 }}>
              {job.credits.map((c, i) => (
                <li key={`${i}-${c.page}`}>
                  {COMMONS_PAGE.test(c.page) ? (
                    <a className="gm-link" href={c.page} target="_blank" rel="noreferrer">
                      {c.title}
                    </a>
                  ) : (
                    c.title
                  )}
                  {c.author ? ` - ${c.author}` : ""} - {c.licence}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}

      {job.status === "RENDERED" && (
        <div className="gm-stack" style={{ marginTop: 12 }}>
          {canFb || canIg ? (
            <div className="gm-row" style={{ flexWrap: "wrap" }}>
              {canFb && (
                <button type="button" className="gm-chip" aria-pressed={fb} onClick={() => setFb((x) => !x)}>
                  Facebook
                </button>
              )}
              {canIg && (
                <button type="button" className="gm-chip" aria-pressed={ig} onClick={() => setIg((x) => !x)}>
                  Instagram
                </button>
              )}
              <button type="button" className="gm-btn small" disabled={pending || !targets.length} onClick={post}>
                {v.publishNow}
              </button>
            </div>
          ) : (
            <p className="gm-hint">{v.noTargets}</p>
          )}
        </div>
      )}
      {job.videoUrl && job.kind !== "story" && (
        <p style={{ marginTop: 10 }}>
          <DownloadLink url={job.videoUrl} className="gm-link" />
        </p>
      )}
      {job.videoUrl && job.kind === "story" && (
        // A finished story: the owner often takes it to YouTube (a single video is added there from Publish or YouTube Studio), so Download and the caption with its photo credits are here.
        <div className="gm-stack" style={{ marginTop: 10 }}>
          <div className="gm-row" style={{ flexWrap: "wrap" }}>
            <DownloadLink url={job.videoUrl} />
            <CopyButton text={captionWithCredits(job, v.photoCredits)} disabled={!job.caption && !(job.credits && job.credits.length > 0)} />
          </div>
          <p className="gm-hint" style={{ margin: 0 }}>{v.youtubeNote}</p>
          {job.credits && job.credits.length > 0 && <p className="gm-hint" style={{ margin: 0 }}>{v.creditsTravel}</p>}
        </div>
      )}
      {(err || job.error) && job.status !== "POSTED" && <p className="gm-err">{err ?? job.error}</p>}
    </div>
  );
}
