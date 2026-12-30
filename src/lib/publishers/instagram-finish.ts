// Instagram posts whose video was still processing when the publish call ran out of time.
//
// Instagram keeps a media container for about a day, so instead of reporting the post as
// failed, publish-core parks the container here and the every-minute cron finishes it the
// moment Instagram says FINISHED. Each row is claimed before media_publish is sent, and a
// publish call that got no answer is never sent again (the post may be live), so nothing
// goes out twice.
import { db } from "@/lib/db";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { tellOwners } from "@/lib/merchant/failed-posts";
import { failureReason } from "@/lib/merchant/post-reason";
import { withAccounts } from "@/lib/oauth/account-scope";
import { noteFault, publishDetail } from "@/lib/ops/fault-words";
import { apiErrorText } from "./failure";
import { getIgCred, igNotReadyYet, V } from "./instagram";

/** Containers older than this are given up (Instagram expires them after about 24 h). */
const GIVE_UP_MS = 6 * 60 * 60 * 1000;
const BATCH = 8;

/** The items of a carousel that waits for its videos; `containerId` once the carousel itself was made. */
interface ParkedCarousel { children: string[]; caption: string; containerId?: string }

/** Park a container that was still processing. Never throws. */
export async function parkInstagramContainer(row: { tenantId: string; igUserId: string; containerId: string; carousel?: ParkedCarousel; draftId?: string | null }): Promise<boolean> {
  for (let n = 1; ; n++) {
    try {
      await db.igPending.create({ data: { tenantId: row.tenantId, igUserId: row.igUserId, containerId: row.containerId, ...(row.carousel ? { carousel: { ...row.carousel } } : {}) } });
      return true;
    } catch (e) {
      // Already parked by an earlier attempt: that one will finish it.
      if ((e as { code?: string }).code === "P2002") return true;
      // Asked again: the row may have been written although the answer was lost, and "not parked" makes the clock send the post anew.
      if (n < 3) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      console.error("[instagram] parking failed:", e instanceof Error ? e.message : "unknown error");
      return false;
    }
  }
}

async function graph(path: string, token: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${V}/${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`, { ...init, signal: AbortSignal.timeout(12_000) });
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/** A parked post that will not go out (or may have): kept on its row for the clock, and in the log like every failed post, so nothing is lost in silence.
 * `from` is where this call left the row: an overlapping call may have published it since it was read, and that must stand. */
async function fail(row: { id: string; tenantId: string; igUserId: string; containerId: string }, lastError: string, from: "WAITING" | "PUBLISHING", status: "FAILED" | "UNKNOWN" = "FAILED"): Promise<number> {
  const mine = await db.igPending.updateMany({ where: { id: row.id, status: from }, data: { status, lastError } });
  if (mine.count !== 1) return 0;
  // A scheduled post that waits for this video tells its owner itself (scheduled-run.ts); any other post was told it "is published
  // automatically", so its failure is pushed here and kept in the Publish screen's list.
  const unheld = !(await heldByClock(row));
  await db.auditLog.create({
    data: { tenantId: row.tenantId, actor: "SYSTEM", action: "app.publish_failed", reasoning: "Failed to publish to IG after Instagram processed the post.", metadata: { target: "IG", accountId: row.igUserId, error: lastError, late: true, ...(unheld ? { unheld: true } : {}) } },
  });
  noteFault("publish", publishDetail("IG", lastError), row.tenantId);
  if (unheld) await tellOwners(row.tenantId, "ig_late", (lang) => ({ title: POSTS_WORDS[lang].pushTitle, body: failureReason("IG", lastError, lang) }), "/app/publish");
  return 1;
}

async function heldByClock(row: { tenantId: string; containerId: string }): Promise<boolean> {
  try {
    const post = await db.scheduledPost.findFirst({
      where: { tenantId: row.tenantId, status: { in: ["PENDING", "RUNNING"] }, input: { path: ["clock", "outcomes"], array_contains: [{ containerId: row.containerId }] } },
      select: { id: true },
    });
    return !!post;
  } catch {
    // Not known: better told twice than not at all.
    return false;
  }
}

const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

/** Where a container stands, with Instagram's own words when it failed. No answer counts as still processing. */
async function standing(id: string, token: string): Promise<{ code: string; words: string }> {
  const s = await graph(`${id}?fields=status_code,status`, token);
  const code = typeof s?.status_code === "string" ? s.status_code : "IN_PROGRESS";
  const said = typeof s?.status === "string" && s.status !== code ? `: ${s.status.slice(0, 200)}` : "";
  return { code, words: `${code}${said}` };
}

/** The carousel's own container, made once every item is ready. Making it publishes nothing, so an unanswered try is simply made again. */
async function carouselContainer(row: { id: string; igUserId: string }, c: ParkedCarousel, token: string): Promise<{ id: string } | { error: string } | "wait"> {
  if (c.containerId) return { id: c.containerId };
  const items = await Promise.all(c.children.map((id) => standing(id, token)));
  const bad = items.findIndex((s) => s.code !== "FINISHED" && s.code !== "IN_PROGRESS");
  if (bad >= 0) {
    const { words } = items[bad];
    return { error: `Instagram carousel item ${bad + 1} status: ${words}` };
  }
  if (items.some((s) => s.code === "IN_PROGRESS")) return "wait";
  const made = await graph(`${row.igUserId}/media`, token, form({ media_type: "CAROUSEL", children: c.children.join(","), caption: c.caption }));
  if (!made) return "wait";
  if (typeof made.id !== "string" && typeof made.id !== "number") return { error: `Instagram carousel container: ${apiErrorText(made)}` };
  const id = String(made.id);
  await db.igPending.update({ where: { id: row.id }, data: { carousel: { children: c.children, caption: c.caption, containerId: id } } });
  return { id };
}

/** Finish what is ready; give up on what failed or waited too long. Never throws. */
export async function finishPendingInstagram(now = Date.now()): Promise<{ published: number; failed: number; waiting: number }> {
  const out = { published: 0, failed: 0, waiting: 0 };
  try {
    // Longest not looked at first: a few that take hours must not keep the others from their turn.
    const rows = await db.igPending.findMany({ where: { status: "WAITING" }, orderBy: { updatedAt: "asc" }, take: BATCH });
    for (const row of rows) {
      if (now - row.createdAt.getTime() > GIVE_UP_MS) {
        out.failed += await fail(row, "still processing after 6 hours", "WAITING");
        continue;
      }
      await withAccounts({ META_INSTAGRAM: row.igUserId }, async () => {
        const cred = await getIgCred(row.tenantId);
        if (!cred || cred.igUserId !== row.igUserId) {
          out.failed += await fail(row, "Instagram account no longer connected", "WAITING");
          return;
        }
        const parked = row.carousel as unknown as ParkedCarousel | null;
        const target = parked ? await carouselContainer(row, parked, cred.token) : { id: row.containerId };
        if (target !== "wait" && "error" in target) {
          out.failed += await fail(row, target.error, "WAITING");
          return;
        }
        const { code: status, words } = target === "wait" ? { code: "IN_PROGRESS", words: "" } : await standing(target.id, cred.token);
        if (target === "wait" || status === "IN_PROGRESS") {
          await db.igPending.update({ where: { id: row.id }, data: { tries: { increment: 1 } } });
          out.waiting++;
          return;
        }
        if (status !== "FINISHED") {
          out.failed += await fail(row, `container status ${words}`, "WAITING");
          return;
        }
        // Claim before publishing: a second tick that reaches this row gets count 0.
        const claim = await db.igPending.updateMany({ where: { id: row.id, status: "WAITING" }, data: { status: "PUBLISHING" } });
        if (claim.count !== 1) return;
        const pub = await graph(`${row.igUserId}/media_publish`, cred.token, form({ creation_id: target.id }));
        if (!pub) {
          // No answer: the post may be live. Never sent again.
          out.failed += await fail(row, "no answer from media_publish", "PUBLISHING", "UNKNOWN");
          return;
        }
        if (igNotReadyYet(pub.error)) {
          // Nothing was published: back in the queue for the next minute (given up after 6 hours like the rest).
          await db.igPending.update({ where: { id: row.id }, data: { status: "WAITING", tries: { increment: 1 } } });
          out.waiting++;
          return;
        }
        if (typeof pub.id !== "string" && typeof pub.id !== "number") {
          out.failed += await fail(row, `Instagram publish: ${apiErrorText(pub)}`, "PUBLISHING");
          return;
        }
        const mediaId = String(pub.id);
        const link = await graph(`${mediaId}?fields=permalink`, cred.token);
        const url = typeof link?.permalink === "string" ? link.permalink : undefined;
        await db.igPending.update({ where: { id: row.id }, data: { status: "DONE", mediaId } });
        await db.auditLog.create({
          data: { tenantId: row.tenantId, actor: "SYSTEM", action: "app.publish", reasoning: "Published to IG once Instagram finished processing the video.", metadata: { target: "IG", accountId: row.igUserId, ...(url ? { url } : {}), late: true } },
        });
        out.published++;
      });
    }
  } catch (e) {
    console.error("[instagram] finishing failed:", e instanceof Error ? e.message : "unknown error");
  }
  return out;
}
