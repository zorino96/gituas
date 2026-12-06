// ---------------------------------------------------------------------------
//  Page webhook events beyond comments and messages (OC-3-FB, G-51): shares, mentions, ratings and message reactions.
// ---------------------------------------------------------------------------
//
//  parseEntry (webhook-parse.ts) answers the shop, so it keeps only new comments and messages. This module reads the OTHER events of the same
//  entry and keeps a short record of them, without ever answering anybody and without any notification to the owner:
//    feed      item "share" (share_id, post_id, from, link, message)          a person shared one of the Page's posts
//    feed      item "reaction" (reaction_type, post_id)                       counted by Facebook itself: parsed, NOT stored one by one
//    mention   (post_id / comment_id, message, from)                          someone mentioned the Page in a post or comment
//    ratings   (rating, recommendation_type, review_text, reviewer_name)      Page reviews; needs a read permission we do not hold, so none arrive today
//    messaging message_reactions: { sender, reaction: { mid, action, emoji } } a customer reacted to a message the shop sent
//  Docs read 2026-12-07: developers.facebook.com/docs/graph-api/webhooks/reference/page/ (field names and the feed `item` enum).
//  The Page must also be subscribed to these fields (the `mention`, `ratings` and `message_reactions` fields in the app dashboard / subscribed_apps);
//  a field that is not subscribed simply never arrives. Pure functions: nothing here touches the network; recordSignals writes one AuditLog row each.

export type PageSignal =
  | { kind: "share"; postId: string | null; shareId: string | null; fromName: string | null; link: string | null; text: string }
  | { kind: "post_reaction"; postId: string | null; reaction: string | null; fromName: string | null }
  | { kind: "mention"; postId: string | null; commentId: string | null; item: string | null; fromName: string | null; text: string }
  | { kind: "rating"; rating: number | null; recommendation: string | null; reviewerName: string | null; text: string }
  | { kind: "message_reaction"; messageId: string | null; action: string | null; emoji: string | null };

type Obj = Record<string, unknown>;
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);

/** The extra events of one webhook entry. Removals and everything we do not know are dropped. */
export function parsePageSignals(object: string | undefined, entry: unknown): PageSignal[] {
  if (object !== "page") return [];
  const e = (entry ?? {}) as Obj;
  const out: PageSignal[] = [];
  for (const change of Array.isArray(e.changes) ? (e.changes as Obj[]) : []) {
    const v = (change?.value ?? {}) as Obj;
    const from = (v.from ?? {}) as Obj;
    if (v.verb === "remove" || v.verb === "delete") continue;
    if (change.field === "feed") {
      if (v.item === "share") out.push({ kind: "share", postId: str(v.post_id), shareId: str(v.share_id), fromName: str(from.name, 80), link: str(v.link, 500), text: str(v.message) ?? "" });
      else if (v.item === "reaction") out.push({ kind: "post_reaction", postId: str(v.post_id), reaction: str(v.reaction_type, 30), fromName: str(from.name, 80) });
    } else if (change.field === "mention") {
      out.push({ kind: "mention", postId: str(v.post_id), commentId: str(v.comment_id), item: str(v.item, 30), fromName: str(from.name, 80), text: str(v.message) ?? "" });
    } else if (change.field === "ratings") {
      out.push({ kind: "rating", rating: typeof v.rating === "number" ? v.rating : null, recommendation: str(v.recommendation_type, 20), reviewerName: str(v.reviewer_name, 80), text: str(v.review_text) ?? "" });
    }
  }
  for (const m of Array.isArray(e.messaging) ? (e.messaging as Obj[]) : []) {
    const r = m?.reaction && typeof m.reaction === "object" ? (m.reaction as Obj) : null;
    if (r) out.push({ kind: "message_reaction", messageId: str(r.mid, 200), action: str(r.action, 20), emoji: str(r.emoji, 20) ?? str(r.reaction, 30) });
  }
  return out;
}

/** What is kept: everything except single post reactions (Facebook counts those itself: ask for the post's numbers instead). */
export const isStored = (s: PageSignal): boolean => s.kind !== "post_reaction";

const PER_ENTRY_CAP = 20;

/** One AuditLog row per stored event (action "fb.signal"), at most 20 per webhook entry. Never throws: a webhook must answer quickly. */
export async function recordSignals(tenantId: string, signals: readonly PageSignal[]): Promise<number> {
  const keep = signals.filter(isStored).slice(0, PER_ENTRY_CAP);
  if (!keep.length) return 0;
  try {
    const { db } = await import("@/lib/db");
    await db.auditLog.createMany({
      data: keep.map((s) => ({
        tenantId,
        actor: "SYSTEM" as const,
        action: "fb.signal",
        reasoning: `Facebook ${s.kind.replace("_", " ")} received.`,
        metadata: JSON.parse(JSON.stringify(s)),
      })),
    });
    return keep.length;
  } catch {
    return 0;
  }
}

export interface StoredSignal {
  at: string;
  signal: PageSignal;
}

/** The recent stored events of one workspace, newest first. */
export async function recentSignals(tenantId: string, days = 30, limit = 25): Promise<StoredSignal[]> {
  const { db } = await import("@/lib/db");
  const rows = await db.auditLog.findMany({
    where: { tenantId, action: "fb.signal", createdAt: { gte: new Date(Date.now() - Math.min(Math.max(days, 1), 90) * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 50),
    select: { createdAt: true, metadata: true },
  });
  return rows.filter((r) => r.metadata && typeof r.metadata === "object").map((r) => ({ at: r.createdAt.toISOString(), signal: r.metadata as unknown as PageSignal }));
}
