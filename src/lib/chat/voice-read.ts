// The owner's chat reads a buyer's Instagram / Messenger voice note.
// Meta's read API returns a voice note as a message with no text and no attachment, so the chat cannot hear it
// from there. The webhook keeps every voice note with its audio url (even with automation off); this module finds
// those rows by the message id the read API gave, transcribes the ones not yet read, and returns their words.
import { db } from "@/lib/db";
import { bookUnheard, settleNote } from "@/lib/ai/note-cost";
import { chargeRender, refundRender } from "@/lib/ai/render-spend";
import { takeMonthly } from "@/lib/ai/slots";
import { downloadMetaAudio, voiceContent } from "@/lib/shop/voice-note";
import { readAudio } from "@/lib/voice/stt";
import { isOutsideShop } from "@/lib/workspace/outside";

/** At most this many notes are transcribed in one chat step; older ones say they were not read yet. */
export const VOICE_READS_PER_CALL = 3;
/** A transcription needs this much of the chat step's time left, or it is not started. */
const MIN_LEFT_MS = 25_000;
/**
 * Files and voice notes heard a month in a workspace whose plan has no AI credit to take the speech-to-text from (MCP Unlimited alone,
 * Free, a comped workspace). We pay for each one, and a note with no words in it (or a live one of message-file.ts) is heard again on
 * every call: without a stop, one client in a loop would cost more than its plan pays. A silent note counts too, because it was paid for.
 * One stop for both readers (this one and message-file.ts): the metric "file_speech_month".
 */
export const UNPAID_SPEECH_PER_MONTH = 100;

export type VoiceRead =
  | { state: "heard"; text: string }
  /** Kept, but not transcribed: no time left in this step, the AI allowance could not cover it, or an uncharged workspace's monthly stop. */
  | { state: "later" }
  /** Not heard, and this read does not hear (ToolCtx.hearVoice false): read_message_file of /mcp does. */
  | { state: "unread" }
  /** The audio could not be fetched or heard (expired link, silence, unsupported format). */
  | { state: "unheard" };

/** The words already stored for a note ("[audio] words"), or null when it was never transcribed. */
export function storedWords(content: string | null): string | null {
  if (!content?.startsWith("[audio]")) return null;
  const words = content.slice("[audio]".length).trim();
  return words || null;
}

/** What the model reads in place of the empty message. */
export function voiceText(r: VoiceRead): string {
  if (r.state === "heard") return `[voice note] ${r.text}`;
  if (r.state === "later") return "[voice note, not transcribed yet: ask again to read it. If it stays unread, it cannot be read for now (the workspace's speech-to-text may be used up)]";
  // Starts with "[voice note" like the others, so the message keeps its fileId (reads-shape.ts metaFileId).
  if (r.state === "unread") return "[voice note not heard yet: read_message_file hears it with this fileId]";
  return "[voice note that could not be heard: ask the customer to write it]";
}

/**
 * Voice notes among the given Meta message ids (the read API's ids are the webhook's `mid`), by message id.
 * Ids that are not voice notes are simply absent. Never throws: a failure leaves the message as it was.
 * `listen` false: nothing is heard, charged or written; a note without stored words is "unread".
 */
export async function readVoiceNotes(tenantId: string, messageIds: string[], deadline: number, listen = true): Promise<Map<string, VoiceRead>> {
  const out = new Map<string, VoiceRead>();
  if (!messageIds.length) return out;
  try {
    const rows = await db.conversationMessage.findMany({
      where: { store: { tenantId }, channelType: "DM", direction: "INBOUND", externalMessageId: { in: messageIds.slice(0, 40) }, content: { startsWith: "[audio]" } },
      select: { id: true, externalMessageId: true, content: true, audioUrl: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    const todo: typeof rows = [];
    for (const r of rows) {
      if (!r.externalMessageId) continue;
      const words = storedWords(r.content);
      if (words) out.set(r.externalMessageId, { state: "heard", text: words });
      else if (r.audioUrl) todo.push(r);
      else out.set(r.externalMessageId, { state: "unheard" });
    }
    if (!listen) {
      for (const r of todo) out.set(r.externalMessageId!, { state: "unread" });
      return out;
    }
    // Newest first; the rest wait for the next ask.
    const now = todo.slice(0, VOICE_READS_PER_CALL);
    for (const r of todo.slice(VOICE_READS_PER_CALL)) out.set(r.externalMessageId!, { state: "later" });
    if (deadline - Date.now() < MIN_LEFT_MS) {
      for (const r of now) out.set(r.externalMessageId!, { state: "later" });
      return out;
    }
    await Promise.all(
      now.map(async (r) => {
        // Never past the step's deadline: a slow transcription keeps running and stores its words for the next ask.
        const left = Math.max(0, deadline - Date.now() - 1_500);
        const late = new Promise<VoiceRead>((res) => setTimeout(() => res({ state: "later" }), left));
        out.set(r.externalMessageId!, await Promise.race([hear(tenantId, r.id, r.audioUrl!), late]));
      }),
    );
  } catch (e) {
    console.error("[chat:voice]", e instanceof Error ? e.message : "failed");
  }
  return out;
}

async function hear(tenantId: string, rowId: string, url: string): Promise<VoiceRead> {
  const got = await downloadMetaAudio(url).catch(() => null);
  if (!got) return { state: "unheard" };
  // The same price as the shop's own voice-note reading: out of the workspace's AI allowance.
  const charge = await chargeRender(tenantId, "note");
  if (!charge.ok) return { state: "later" };
  // Not charged: the same monthly stop as the files read for the AI apps.
  if (!charge.charged && !(await takeMonthly(tenantId, "file_speech_month", UNPAID_SPEECH_PER_MONTH))) return { state: "later" };
  const outside = await isOutsideShop(tenantId);
  const { heard: t, unheardUsd } = await readAudio(got.audio, got.mime, process.env, { outside }).catch(() => ({ heard: null, unheardUsd: 0 }));
  if (!t?.text?.trim()) {
    // The note's price goes back, but what the tries without words were paid stays in the books.
    if (charge.charged) {
      await refundRender(tenantId, "note");
      void bookUnheard(tenantId, unheardUsd);
    }
    return { state: "unheard" };
  }
  if (charge.charged) void settleNote(tenantId, t.costUsd);
  await db.conversationMessage.update({ where: { id: rowId }, data: { content: voiceContent(t.text) } }).catch(() => undefined);
  return { state: "heard", text: t.text.trim() };
}
