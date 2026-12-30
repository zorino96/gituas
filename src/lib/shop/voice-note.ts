// A buyer's voice note → its words, so the shop's AI (and the owner, in the inbox) can read it.
// The message is stored as "[audio] <transcript>" — the same media token WhatsApp media already use —
// before the pipeline runs; when nothing could be heard it stays "[audio]" and the owner listens.
import { db } from "@/lib/db";
import { metaMediaUrl } from "@/lib/meta-cdn";
import { WA_GRAPH } from "@/lib/whatsapp/cloud";
import { STT_MAX_BYTES, readAudio } from "@/lib/voice/stt";
import { fileUrl, getFileInfo } from "@/lib/telegram/api";
import { tgTokenFor } from "@/lib/telegram/account";
import { pausedFor } from "./broken";
import { accountFor } from "./meta-client";
import { startOfShopDay } from "./pipeline";
import { isStorePlan, PLAN_SELECT, storeCaps, type AiPlan } from "./plans";
import { planInForce, plansOf } from "./tenant-plans";
import { chargeRender, refundRender } from "@/lib/ai/render-spend";
import { bookUnheard, settleNote } from "@/lib/ai/note-cost";

export type VoiceSource =
  /** Instagram / Messenger: the attachment's CDN url (no token needed). */
  | { kind: "url"; url: string }
  /** WhatsApp: a media id the store's token can fetch. */
  | { kind: "wa"; mediaId: string }
  /** Telegram: a file id the store's bot token can fetch. */
  | { kind: "tg"; fileId: string };

export { metaMediaUrl };

async function readCapped(res: Response): Promise<Buffer | null> {
  const size = Number(res.headers.get("content-length") ?? 0);
  if (size > STT_MAX_BYTES) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length && buf.length <= STT_MAX_BYTES ? buf : null;
}

/** A voice note's audio from Meta's CDN (Instagram / Messenger attachment url): null when the url is not Meta's, gone, or too big. */
export async function downloadMetaAudio(url: string): Promise<{ audio: Buffer; mime: string } | null> {
  if (!metaMediaUrl(url)) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const audio = await readCapped(res);
  return audio ? { audio, mime: (res.headers.get("content-type") ?? "audio/mp4").split(";")[0] } : null;
}

type StoreRow = { tenantId: string; fbPageId: string | null; igUserId: string | null; waPhoneNumberId: string | null; tgBotId?: string | null };

/** Telegram's cloud Bot API lets a bot download at most 20 MB. */
const TG_MAX_BYTES = 20 * 1024 * 1024;

async function downloadTg(store: StoreRow, fileId: string): Promise<{ audio: Buffer; mime: string } | null> {
  const token = await tgTokenFor({ tenantId: store.tenantId, tgBotId: store.tgBotId ?? null });
  if (!token) return null;
  const info = await getFileInfo(token, fileId);
  if (!info.ok || (info.result.size ?? 0) > Math.min(STT_MAX_BYTES, TG_MAX_BYTES)) return null;
  const res = await fetch(fileUrl(token, info.result.path), { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const audio = await readCapped(res);
  return audio ? { audio, mime: (res.headers.get("content-type")?.startsWith("audio/") ? res.headers.get("content-type")! : "audio/ogg").split(";")[0] } : null;
}

async function download(store: StoreRow, src: VoiceSource): Promise<{ audio: Buffer; mime: string } | null> {
  if (src.kind === "tg") return downloadTg(store, src.fileId);
  if (src.kind === "url") return downloadMetaAudio(src.url);
  const acc = await accountFor(store, "WHATSAPP");
  if (!acc) return null;
  const meta = await fetch(`https://graph.facebook.com/${WA_GRAPH}/${encodeURIComponent(src.mediaId)}`, {
    headers: { Authorization: `Bearer ${acc.token}` },
    signal: AbortSignal.timeout(10_000),
  });
  const info = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string; file_size?: number };
  if (!meta.ok || !info.url || (info.file_size ?? 0) > STT_MAX_BYTES || !metaMediaUrl(info.url)) return null;
  const res = await fetch(info.url, { headers: { Authorization: `Bearer ${acc.token}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const audio = await readCapped(res);
  return audio ? { audio, mime: (info.mime_type ?? "audio/ogg").split(";")[0] } : null;
}

/**
 * A WhatsApp voice note's media id kept in the row's audioUrl column ("wa-media:<id>"), so a note that was not transcribed when it arrived
 * (automation off, daily number reached) can still be read later from the AI apps (src/lib/chat/message-file.ts). WhatsApp keeps the
 * media for 30 days. Not an address: the inbox never shows it (inboxMedia takes only https addresses of our storage).
 */
export const WA_AUDIO_REF = "wa-media:";
export const waAudioRef = (mediaId: string): string => `${WA_AUDIO_REF}${mediaId}`;
/** A Telegram voice note's file id kept in the row's audioUrl ("tg-file:<file_id>"), like WA_AUDIO_REF: not an address, the inbox never shows it. */
export const TG_AUDIO_REF = "tg-file:";
export const tgAudioRef = (fileId: string): string => `${TG_AUDIO_REF}${fileId}`;
/** The voice source a stored audioUrl names: a Meta CDN url or a kept WhatsApp media id; null for anything else. */
export function voiceSourceOf(audioUrl: string | null | undefined): VoiceSource | null {
  if (!audioUrl) return null;
  if (audioUrl.startsWith(WA_AUDIO_REF)) {
    const id = audioUrl.slice(WA_AUDIO_REF.length);
    return /^[\w.-]{1,128}$/.test(id) ? { kind: "wa", mediaId: id } : null;
  }
  if (audioUrl.startsWith(TG_AUDIO_REF)) {
    const id = audioUrl.slice(TG_AUDIO_REF.length);
    return /^[\w-]{1,200}$/.test(id) ? { kind: "tg", fileId: id } : null;
  }
  return metaMediaUrl(audioUrl) ? { kind: "url", url: audioUrl } : null;
}

/** A voice note's audio for one store (its own WhatsApp token for a media id): null when it cannot be fetched or is too big. */
export async function downloadVoiceOf(storeId: string, src: VoiceSource): Promise<{ audio: Buffer; mime: string } | null> {
  const store = await db.store.findUnique({ where: { id: storeId }, select: { tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, tgBotId: true } });
  return store ? download(store, src) : null;
}

/** "[audio] <words>", kept short enough for the inbox and the AI. */
export function voiceContent(transcript: string): string {
  return `[audio] ${transcript.trim()}`.slice(0, 2000);
}

/**
 * On a paid AI plan the shop has no daily count of voice notes: its AI credit pays for each one. Anyone can send a shop voice notes, so a
 * stranger must not be able to spend that credit with a stream of them: only this many a day from the same buyer are read.
 */
export const VOICE_NOTES_PER_BUYER_PER_DAY = 20;

/**
 * Whether a voice note is read at all. Reading costs speech-to-text credits and anyone can send a
 * voice note to a shop's page, so: only while the shop's automation is on and not paused, and only
 * up to the plan's daily number (`todayCount` already includes this note: it is stored first). On a paid AI plan that number is
 * a flood stop for the whole shop (AI_VOICE_NOTES_PER_SHOP_PER_DAY), beside the number from one buyer (`buyerCount`, this note included).
 */
export function voiceNoteAllowed(i: { automationEnabled: boolean; pausedReason: string | null; plan: string; todayCount: number; aiPlan?: AiPlan | null; buyerCount?: number }): boolean {
  if (!i.automationEnabled || i.pausedReason) return false;
  const limits = storeCaps(isStorePlan(i.plan) ? i.plan : "FREE", i.aiPlan ?? null);
  if (limits.byCredit && (i.buyerCount ?? 0) > VOICE_NOTES_PER_BUYER_PER_DAY) return false;
  return i.todayCount <= limits.voiceNotesPerDay;
}

/** Download + transcription together may take this long: the buyer's reply waits for it. */
export const VOICE_NOTE_BUDGET_MS = 30_000;

function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Transcribe the voice note of a stored message and write its words into the message. Returns the
 * words, or null when the audio could not be fetched or heard, or the shop may not have it read (the
 * message then stays "[audio]"). Never throws and never takes longer than VOICE_NOTE_BUDGET_MS: a
 * failure here must not stop the shop answering.
 */
export async function transcribeVoiceNote(messageId: string, storeId: string, src: VoiceSource): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    const store = await db.store.findUnique({
      where: { id: storeId },
      select: { tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, tgBotId: true, automationEnabled: true, pausedReason: true, tenant: { select: { region: true } }, ...PLAN_SELECT },
    });
    if (!store) return null;
    // The WhatsApp media id is kept first: a note that is not read now can still be read later from the AI apps.
    if (src.kind === "wa") {
      await Promise.resolve()
        .then(() => db.conversationMessage.updateMany({ where: { id: messageId, storeId }, data: { audioUrl: waAudioRef(src.mediaId) } }))
        .catch(() => undefined);
    }
    const today = { storeId, direction: "INBOUND" as const, content: { startsWith: "[audio]" }, createdAt: { gte: startOfShopDay(new Date()) } };
    const todayCount = await db.conversationMessage.count({ where: today });
    const { own, ai, caps } = await planInForce(store);
    let buyerCount: number | undefined;
    if (caps.byCredit) {
      // The same sender in the same store. Notes whose sender is not known are counted together.
      const note = await db.conversationMessage.findFirst({ where: { id: messageId, storeId }, select: { authorId: true } });
      buyerCount = await db.conversationMessage.count({ where: { ...today, authorId: note?.authorId ?? null } });
    }
    // A refused Meta connection silences only its own side (./broken.ts); WhatsApp and Telegram notes are still read.
    let paused = store.pausedReason;
    if (paused) {
      const platform = src.kind === "wa" ? "WHATSAPP" : src.kind === "tg" ? "TELEGRAM" : (await db.conversationMessage.findFirst({ where: { id: messageId, storeId }, select: { platform: true } }))?.platform;
      paused = platform ? pausedFor(paused, platform) : paused;
    }
    if (!voiceNoteAllowed({ automationEnabled: store.automationEnabled, pausedReason: paused, plan: own, todayCount, aiPlan: ai, buyerCount })) return null;
    const got = await download(store, src);
    if (!got) return null;
    // On a paid AI plan the note comes out of the AI credit (allowance first, then the top-up balance); a credit that cannot
    // cover it leaves the message as "[audio]". Other workspaces are not charged.
    const charge = await chargeRender(store.tenantId, "note");
    if (!charge.ok) return null;
    // With no count, "not charged" means the plan could not be read, and nothing else would stop free notes. A test workspace is not
    // charged on purpose, and its other shops still get `byCredit` from storeCaps: its notes are read.
    if (caps.byCredit && !charge.charged && !(await plansOf(store.tenantId)).includes("UNLIMITED")) return null;
    const outside = store.tenant?.region === "outside";
    const { heard: t, unheardUsd } = await readAudio(got.audio, got.mime, process.env, { outside }).catch(() => ({ heard: null, unheardUsd: 0 }));
    if (!t) {
      // The note's price goes back, but what the tries without words were paid stays in the books.
      if (charge.charged) {
        await refundRender(store.tenantId, "note");
        void bookUnheard(store.tenantId, unheardUsd);
      }
      return null;
    }
    // Not awaited: the buyer's reply does not wait for the book-keeping.
    if (charge.charged) void settleNote(store.tenantId, t.costUsd);
    await db.conversationMessage.update({ where: { id: messageId }, data: { content: voiceContent(t.text) } });
    return t.text;
  };
  try {
    return await within(
      run().catch((e) => {
        console.error("[voice-note]", e instanceof Error ? e.message : "failed");
        return null;
      }),
      VOICE_NOTE_BUDGET_MS,
      null,
    );
  } catch {
    return null;
  }
}
