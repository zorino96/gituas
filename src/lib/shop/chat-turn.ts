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

/** Nothing but "?" or "…?": the buyer is asking where the answer is. */
export const isNudge = (text: string): boolean => /^[\s.…!]*[?؟][\s.…!?؟]*$/.test(text);

/** The message before this one is the buyer's, from the last day, and nobody answered it. One on the owner's own pile (a complaint) stays theirs. */
export async function stillWaiting(i: { storeId: string; tenantId: string; platform: Platform; senderId: string; messageId: string; now: Date }): Promise<boolean> {
  const last = await db.conversationMessage.findFirst({
    where: { storeId: i.storeId, platform: i.platform, channelType: "DM", authorId: i.senderId, id: { not: i.messageId }, createdAt: { gt: new Date(i.now.getTime() - DAY) } },
    orderBy: { createdAt: "desc" },
    select: { direction: true, outcome: true, outcomeReason: true, createdAt: true },
  });
  if (last?.direction !== "INBOUND" || last.outcome !== "FLAGGED" || !["no_product", "unclear", "ai_limit"].includes(last.outcomeReason ?? "")) return false;
  return !(await db.threadPause.count({ where: { tenantId: i.tenantId, platform: i.platform, threadKey: i.senderId, createdAt: { gt: last.createdAt } } }));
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

const NO_SILENCE = /بێ ?دەنگ\s*مەب|بێ ?وەڵام\s*مەهێڵ|(?:وەڵام|جواب)ی?\s*هەموو\s*(?:نامە|پەیام|مەسج|کەس)|(?:رد|جاوب|اجب|أجب)\s*علی\s*(?:کل|جمیع)\s*(?:ال)?رسا|لا\s*ت(?:سکت|ترک)|(?:answer|reply to|respond to)\s+(?:every|all|each)\s+(?:\p{L}+\s+)?(?:message|dm)|never\s+(?:be|stay|go)\s+(?:silent|quiet)/u;
const BUT_NOT = /(?:مەدە|نەدە|مەنووس)|(?:do not|don['’]?t|never)\s+(?:answer|reply|respond)|لا\s*ت(?:رد|جاوب|جب)/u;

/** The owner wants no message left without an answer: thanks and unsure ones are answered too, only stickers and emoji are not. */
export function neverSilent(brief: string | null | undefined): boolean {
  if (!brief) return false;
  return brief.toLowerCase().replace(/[يى]/g, "ی").replace(/ك/g, "ک").split(/[\n.!؛;]/).some((s) => NO_SILENCE.test(s) && !BUT_NOT.test(s));
}
