import { db } from "@/lib/db";
import { FB_V } from "@/lib/publishers/facebook";
import { V as IG_V } from "@/lib/publishers/instagram";
import type { StoreAccount } from "./meta-client";
import { classifyMetaError } from "./meta-errors";

/**
 * Messenger and Instagram send no copy of what the shop types in their own apps (echoes are dropped), so the chat is read before a
 * late answer. True: the shop wrote there after this message (what we sent ourselves does not count). "token": the access is
 * still refused. Null: it cannot be told.
 */
export async function wroteInApp(row: { storeId: string; authorId: string; createdAt: Date }, acc: StoreAccount): Promise<boolean | "token" | null> {
  const facebook = acc.platform === "META_FACEBOOK";
  const get = async <T>(path: string, query: Record<string, string>): Promise<T[]> => {
    const res = await fetch(`${facebook ? FB_V : IG_V}/${path}?${new URLSearchParams({ ...query, access_token: acc.token })}`, { signal: AbortSignal.timeout(8_000) });
    const body = (await res.json().catch(() => null)) as { data?: T[] } | null;
    if (!res.ok || !Array.isArray(body?.data)) throw classifyMetaError(res.status, body);
    return body.data;
  };
  try {
    const [thread] = await get<{ id: string }>(`${acc.accountId}/conversations`, { platform: facebook ? "messenger" : "instagram", user_id: row.authorId });
    if (!thread) return null;
    const messages = await get<{ id: string; from?: { id?: string }; created_time?: string }>(`${encodeURIComponent(thread.id)}/messages`, { fields: "id,from,created_time", limit: "10" });
    const later = messages.filter((m) => m.from?.id && m.from.id !== row.authorId && Date.parse(m.created_time ?? "") > row.createdAt.getTime()).map((m) => m.id);
    if (!later.length) return false;
    const ours = await db.outboxJob.findMany({ where: { storeId: row.storeId, sentId: { in: later } }, select: { sentId: true } });
    return later.length > ours.length;
  } catch (e) {
    return e === "token" ? "token" : null;
  }
}
