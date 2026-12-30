// Posts that did not go out and that the person was not looking at when it happened: a scheduled post that is out on one platform only, and an
// Instagram video that was given up on later. Read for the Publish screen; and one web push to the owner, at most one an hour for a matter.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import type { Target } from "@/lib/merchant/caption";
import type { PublishOutcome } from "@/lib/merchant/publish-core";
import { sendPush } from "@/lib/push/send";
import { ownerUiLang } from "@/lib/workspace/outside";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface FailedPart {
  target: Target;
  accountName?: string;
  error: string;
}

/** The platforms a finished scheduled post did not reach: from its answers, or (rows without them) from lastError ("IG: ... | FB: ..."). */
export function failedParts(result: unknown, lastError: string | null): FailedPart[] {
  if (Array.isArray(result) && result.length) {
    return (result as PublishOutcome[]).filter((o) => !o.ok && !o.pending).map((o) => ({ target: o.target, ...(o.accountName ? { accountName: o.accountName } : {}), error: o.error ?? "" }));
  }
  return (lastError ?? "").split(/ \| (?=(?:FB|IG|YT|TT|TG): )/).flatMap((part) => {
    const m = /^(FB|IG|YT|TT|TG): ([\s\S]*)$/.exec(part);
    return m ? [{ target: m[1] as Target, error: m[2] }] : [];
  });
}

/** Scheduled posts of the last 14 days that are out somewhere and failed somewhere (status DONE), until they are dismissed. */
export async function partlyPosted(tenantId: string, now = Date.now()) {
  const rows = await db.scheduledPost.findMany({
    where: { tenantId, status: "DONE", lastError: { not: null }, runAt: { gt: new Date(now - 14 * DAY) } },
    orderBy: { runAt: "desc" },
    take: 30,
    select: { id: true, runAt: true, input: true, lastError: true, result: true },
  });
  // Judged on the answers, not on lastError: a note about a video still processing is not a failure.
  return rows.map((r) => ({ ...r, failures: failedParts(r.result, r.lastError) })).filter((r) => r.failures.length);
}

/** Instagram videos given up on in the last three days that no scheduled post speaks for (instagram-finish.ts marks them `unheld`). */
export async function lateFailures(tenantId: string, now = Date.now()) {
  const rows = await db.auditLog.findMany({
    where: { tenantId, action: "app.publish_failed", createdAt: { gt: new Date(now - 3 * DAY) }, metadata: { path: ["unheld"], equals: true } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, createdAt: true, metadata: true },
  });
  return rows.map((r) => ({ id: r.id, at: r.createdAt, error: String((r.metadata as { error?: unknown } | null)?.error ?? "") }));
}

/** One web push to the workspace's owners. A second one for the same matter within an hour is left out. Never throws. */
export async function tellOwners(tenantId: string, matter: "ig_late" | "autopilot", say: (lang: Lang) => { title: string; body: string }, url: string, now = Date.now()): Promise<void> {
  try {
    const action = `push.post_failed_${matter}`;
    if (await db.auditLog.findFirst({ where: { tenantId, action, createdAt: { gt: new Date(now - HOUR) } }, select: { id: true } })) return;
    await db.auditLog.create({ data: { tenantId, actor: "SYSTEM", action, reasoning: "Told the owner that a post did not go out." } });
    const [owners, lang] = await Promise.all([db.membership.findMany({ where: { tenantId, role: "OWNER" }, select: { userId: true } }), ownerUiLang(tenantId)]);
    const words = say(lang);
    for (const o of owners) await sendPush(o.userId, { ...words, body: words.body.slice(0, 300), url, tag: `${matter}-${tenantId}` }, { tenantId });
  } catch {
    // a notice must never change what happens to the post
  }
}
