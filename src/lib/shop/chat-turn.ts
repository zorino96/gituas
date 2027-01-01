// Two small questions the pipeline asks about a chat before it lets the assistant stay quiet: did we just ask this buyer
// something, and did the owner say what to do with a complaint.

import { db } from "@/lib/db";

const DAY = 86_400_000;
/** A longer message stands on its own: it is not a short answer to a question of ours. */
export const SHORT_ANSWER = 40;

/** The newest thing the shop sent this buyer in the last day was a question. */
export async function weAsked(storeId: string, senderId: string, now: Date): Promise<boolean> {
  const last = await db.outboxJob.findFirst({
    where: { storeId, recipientId: senderId, status: "SENT", kind: { in: ["DM_ANSWER", "PRIVATE_REPLY"] }, updatedAt: { gt: new Date(now.getTime() - DAY) } },
    orderBy: { updatedAt: "desc" },
    select: { payload: true },
  });
  const text = (last?.payload as { message?: { text?: unknown } } | null | undefined)?.message?.text;
  return typeof text === "string" && /[?؟]/.test(text);
}

/** "Complaint" in the words owners write it in. Read after Arabic yeh and kaf are made the Kurdish ones. */
const COMPLAINT_WORDS = /گلەیی|گلەمەند|سکاڵا|شکوی|شکوا|شکاوی(?!\p{L})|[یتا]شتک[یا]|complain/u;

/** The owner's instructions speak of complaints, so the assistant may answer one as they say. */
export const answersComplaints = (brief: string | null | undefined): boolean =>
  !!brief && COMPLAINT_WORDS.test(brief.toLowerCase().replace(/[يى]/g, "ی").replace(/ك/g, "ک"));
