// Telling buyers that an AI answers them (EU AI Act, article 50, and Meta's messaging rules). A workspace opened outside Iraq
// always does; any other shop does when its owner switches it on. The first automatic message a buyer gets begins with one short
// line, once in their chat and once under a comment, whatever wrote the rest of it. With the notice off nothing here changes a reply.

import { db } from "@/lib/db";
import type { JobPayload, JobSpec, OutboxKind } from "./jobs";
import type { Lang } from "./money";

export const AI_NOTICE: Record<Lang, string> = {
  ckb: "ئەمە وەڵامێکی ئۆتۆماتیکی ژیریی دەستکردە لەلایەن فرۆشگاکەوە؛ کەسێکیش دەتوانێت وەڵامت بداتەوە.",
  kmr: "ئەڤە بەرسڤەکا ئۆتۆماتیکی یا ژیریا دەستکردە ژ لایێ فرۆشگەهێ ڤە؛ کەسەک ژی دشێت بەرسڤا تە بدەت.",
  ar: "هذا رد تلقائي بالذكاء الاصطناعي من المتجر، ويمكن لشخص من الفريق أن يرد عليك أيضاً.",
  ku_latn: "Eme welamêkî otomatîkî AI ye le layen firoşgakewe; kesêkîş detwanêt welamit bidatewe.",
  en: "This is an automatic AI reply from the shop. A person can answer you too.",
};

/** The owner cannot switch the notice off: the workspace was opened outside Iraq. Unknown places keep the default. */
export const noticeRequired = (region: string | null | undefined): boolean => region === "outside";

export const noticeOn = (store: { aiNotice?: boolean; tenant?: { region?: string | null } }): boolean => noticeRequired(store.tenant?.region) || store.aiNotice === true;

/** Where a buyer reads a reply: under their comment, or in their chat. Each place gets the line once. */
const PLACES: readonly (readonly OutboxKind[])[] = [["PUBLIC_REPLY"], ["PRIVATE_REPLY", "DM_ANSWER"]];

/** The same job with the line in front. A Facebook product card has no room for it, so its plain-text version is sent instead. */
export function withNotice(spec: JobSpec, lang: Lang): JobSpec {
  const p = spec.payload;
  const say = (text: string) => `${AI_NOTICE[lang]}\n\n${text}`;
  const payload: JobPayload = { ...p, aiNotice: true };
  if (p.text !== undefined) payload.text = say(p.text);
  else if (p.message && "text" in p.message) payload.message = { ...p.message, text: say(p.message.text) };
  else if (p.fallbackText) payload.message = { text: say(p.fallbackText) };
  else return spec;
  delete payload.fallbackText;
  return { ...spec, payload };
}

/** Whether this buyer already got the line here. Only a SENT job counts; when it cannot be read they are told again rather than not at all. */
async function told(storeId: string, buyer: string | null, kinds: readonly OutboxKind[]): Promise<boolean> {
  if (!buyer) return false;
  // A comment's author id and the same person's chat id can differ: the message that was answered knows one, the sent job the other.
  const where = { storeId, status: "SENT" as const, kind: { in: [...kinds] }, payload: { path: ["aiNotice"], equals: true }, OR: [{ recipientId: buyer }, { message: { authorId: buyer } }] };
  return (await db.outboxJob.count({ where }).catch(() => 0)) > 0;
}

/** The planned replies to one buyer, with the line on those that are the first they get in that place. */
export async function tellBuyer(store: { id: string; aiNotice?: boolean; tenant?: { region?: string | null } }, buyer: string | null, lang: Lang, specs: JobSpec[]): Promise<JobSpec[]> {
  if (!noticeOn(store)) return specs;
  let out = specs;
  for (const kinds of PLACES) {
    const first = out.find((s) => kinds.includes(s.kind));
    if (!first || (await told(store.id, buyer, kinds))) continue;
    out = out.map((s) => (s === first ? withNotice(s, lang) : s));
  }
  // The answer that carries the line goes before the photos.
  return out.some((s) => s.kind === "DM_ANSWER" && s.payload.aiNotice) ? [...out.filter((s) => s.kind !== "DM_PHOTOS"), ...out.filter((s) => s.kind === "DM_PHOTOS")] : out;
}
