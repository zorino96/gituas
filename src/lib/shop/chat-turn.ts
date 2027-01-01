// Two small questions the pipeline asks about a chat before it lets the assistant stay quiet: did we just ask this buyer
// something, and did the owner say what to do with a complaint.

import type { Platform } from "@/generated/prisma/client";
import { db } from "@/lib/db";

const DAY = 86_400_000;
/** A longer message stands on its own: it is not a short answer to a question of ours. */
export const SHORT_ANSWER = 40;

/** The newest thing the shop sent this buyer in the last day was a question, and the owner has not taken the chat over since. */
export async function weAsked(i: { storeId: string; tenantId: string; platform: Platform; senderId: string; now: Date }): Promise<boolean> {
  const { now } = i;
  const last = await db.outboxJob.findFirst({
    where: { storeId: i.storeId, recipientId: i.senderId, status: "SENT", kind: { in: ["DM_ANSWER", "PRIVATE_REPLY"] }, updatedAt: { gt: new Date(now.getTime() - DAY) } },
    orderBy: { updatedAt: "desc" },
    select: { payload: true, updatedAt: true },
  });
  const text = (last?.payload as { message?: { text?: unknown } } | null | undefined)?.message?.text;
  // The "?" inside a link is no question.
  if (typeof text !== "string" || !/[?؟]/.test(text.replace(/https?:\/\/\S+/g, ""))) return false;
  return !(await db.threadPause.count({ where: { tenantId: i.tenantId, platform: i.platform, threadKey: i.senderId, createdAt: { gt: last!.updatedAt } } }));
}

/** Why a message was left without an answer, other than for the owner to answer it ("needs_you", "complaint"): with and without a product in the chat. */
const UNANSWERED = ["no_product", "unclear", "ai_limit", "low_confidence", "other", "negotiation"];

/** Nothing but "?" or "…?": the buyer is asking where the answer is. */
export const isNudge = (text: string): boolean => /^[\s.…!]*[?؟][\s.…!?؟]*$/.test(text);

/**
 * What the buyer wrote in the last day that nobody answered, oldest first; "" when nothing waits, null when the owner answered it. A "?" alone says nothing to a
 * model ("please write it again"): these words are what it has to answer. One on the owner's own pile (a complaint) stays theirs.
 * `byHand`: whether the owner answered in the platform's own app after a moment. Where it cannot be told, the words are not taken up.
 */
export async function waitingWords(i: { storeId: string; tenantId: string; platform: Platform; senderId: string; messageId: string; now: Date; byHand: (since: Date) => Promise<boolean | "token" | null> }): Promise<string | null> {
  const rows = await db.conversationMessage.findMany({
    where: { storeId: i.storeId, platform: i.platform, channelType: "DM", authorId: i.senderId, id: { not: i.messageId }, createdAt: { gt: new Date(i.now.getTime() - DAY) } },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { direction: true, outcome: true, outcomeReason: true, createdAt: true, content: true },
  });
  const end = rows.findIndex((m) => m.direction !== "INBOUND" || m.outcome !== "FLAGGED" || !UNANSWERED.includes(m.outcomeReason ?? ""));
  let open = end < 0 ? rows : rows.slice(0, end);
  if (!open.length) return "";
  // What the buyer wrote before the owner last took the chat over is settled.
  const taken = await db.threadPause.findFirst({
    where: { tenantId: i.tenantId, platform: i.platform, threadKey: i.senderId, createdAt: { gt: open.at(-1)!.createdAt } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (taken) open = open.filter((m) => m.createdAt > taken.createdAt);
  // A mark of ours ("[image]") is no word of theirs.
  const words = open.map((m) => (m.content ?? "").replace(/^\s*\[[a-z]+\]\s*/i, "").trim()).filter((s) => /\p{L}/u.test(s)).reverse().join("\n");
  if (!words) return "";
  const byHand = await i.byHand(open.at(-1)!.createdAt);
  if (byHand !== false) return byHand === true ? null : "";
  return Array.from(words).slice(0, 600).join("");
}

/** "Complaint" in the words owners write it in. Read after Arabic yeh and kaf are made the Kurdish ones. */
const COMPLAINT_WORDS = /گلەیی|گلەمەند|سکاڵا|شکوی|شکوا|شکاوی(?!\p{L})|[یتا]شتک[یا]|complain/u;

/** "Do not answer", "I answer myself": said in the same sentence, the complaint is the owner's own. */
const OWNER_ANSWERS = /(?:وەڵام|جواب)(?:ی|یان)?\s*(?:مەدە|نەدە|مەنووس)|بێدەنگ(?!\s*مەب)|خۆم|(?:لا|ما)\s*ت(?:رد|جاوب|جیب)|[اأ]نا\s*[اأ](?:رد|جاوب)|(?:do not|don['’]?t|never)\s*(?:reply|answer|respond)|no reply|leave (?:it|them) to me|myself/u;

/** The owner's instructions say how to answer a complaint, so the assistant may answer one as they say. */
export function answersComplaints(brief: string | null | undefined): boolean {
  if (!brief) return false;
  const said = brief.toLowerCase().replace(/[يى]/g, "ی").replace(/ك/g, "ک").split(/[\n.!؛;]/).filter((s) => COMPLAINT_WORDS.test(s));
  return said.length > 0 && !said.some((s) => OWNER_ANSWERS.test(s));
}

const NO_SILENCE = /بێ ?دەنگ\s*مەب|بێ ?وەڵام\s*مەهێڵ|(?:وەڵام|جواب)ی?\s*هەموو\s*(?:نامە|پەیام|مەسج|کەس)|(?:رد|جاوب|اجب|أجب)\s*علی\s*(?:کل|جمیع)\s*(?:ال)?رسا|لا\s*تسکت|لا\s*تترک\s+(?:\S+\s+){0,2}(?:بدون|بلا|دون)\s*(?:رد|جواب)|(?:answer|reply to|respond to)\s+(?:every|all|each)\s+(?:\p{L}+\s+)?(?:message|dm)|never\s+(?:be|stay|go)\s+(?:silent|quiet)/u;
const BUT_NOT = /(?:مەدە|نەدە|نادە|مەنووس)|نابێت|پێویست ناکا|پێویست نییە|(?:do not|not to|never)\s+(?:answer|reply|respond)|not (?:need|have)|n['’]t\s+(?:need|have|answer|reply|respond)|لا\s*ت(?:رد|جاوب|جب)|لیس|(?:مو|مش|ما)\s*(?:لازم|ضروری|مطلوب)|لا\s*(?:داعی|یلزم|حاجة)/u;

/** The owner wants no message left without an answer: thanks and unsure ones are answered too, only stickers and emoji are not. */
export function neverSilent(brief: string | null | undefined): boolean {
  if (!brief) return false;
  return brief.toLowerCase().replace(/[يى]/g, "ی").replace(/ك/g, "ک").split(/[\n.!؛;]/).some((s) => NO_SILENCE.test(s) && !BUT_NOT.test(s));
}
