// What would stop a scheduled post, found before its hour: an account that is not connected any more, a file that is gone or is not what
// its name says. Asked when the post is scheduled and again about an hour before it is due (once), so the owner can still fix it.
// Cheap on purpose: our own database and the first bytes of the post's own files, never a call to a platform.

import type { Prisma } from "@/generated/prisma/client";
import { warnAboutPost } from "@/lib/chat/jobs";
import { db } from "@/lib/db";
import { isOwnBlobUrl, type Target } from "@/lib/merchant/caption";
import { mediaOfPost, type PublishMedia } from "@/lib/merchant/carousel";
import type { PublishInput } from "@/lib/merchant/publish-core";
import type { StoredPost } from "@/lib/merchant/scheduled-run";
import { classifyFailure } from "@/lib/publishers/failure";

/** reconnect: no live connection. account: several are connected and the post names none. file: the platform cannot take a file of the post. */
export interface PostProblem {
  target: Target;
  kind: "reconnect" | "account" | "file";
}

const PROVIDER = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM", TT: "TIKTOK", YT: "YOUTUBE", TG: "TELEGRAM" } as const satisfies Record<Target, string>;
/** A post is looked at once it is due within this long. */
export const AHEAD_MS = 60 * 60_000;
/** Too late to fix anything: the post itself says how it went. */
const TOO_LATE_MS = 3 * 60_000;
/** Rows read, and posts looked at, per clock call. */
const READ = 50;
const BATCH = 10;

/**
 * Telegram: the channels of a post are TelegramChat rows of the shop (asked ids are row ids, not connection ids). reconnect: no bot, a channel
 * that is gone, or (only for a post due within the hour) a channel the bot can no longer post to. account: several channels and none named.
 */
async function telegramKind(tenantId: string, post: PublishInput, at: Date): Promise<PostProblem["kind"] | null> {
  const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true } });
  if (!store) return "reconnect";
  const asked = [...new Set(post.accounts?.TG ?? [])];
  const rows = await db.telegramChat.findMany({ where: { storeId: store.id, ...(asked.length ? { id: { in: asked } } : {}) }, select: { id: true, canPost: true } });
  if (!rows.length || rows.length < asked.length) return "reconnect";
  if (!asked.length && rows.length > 1) return "account";
  if (at.getTime() - Date.now() <= AHEAD_MS && rows.some((r) => !r.canPost)) return "reconnect";
  return null;
}

/** The account problems of a post at the moment `at`. With `history`, a connection whose last post was refused for its access counts as broken too. */
async function accountProblems(tenantId: string, post: PublishInput, at: Date, history: boolean): Promise<PostProblem[]> {
  const rows = (
    await db.oAuthCredential.findMany({
      where: { tenantId, provider: { in: post.targets.map((t) => PROVIDER[t]) } },
      select: { provider: true, providerAccountId: true, expiresAt: true, refreshTokenEncrypted: true, updatedAt: true },
    })
  ).filter((r) => !r.providerAccountId.startsWith("act_") && r.providerAccountId !== "unknown");
  const out: PostProblem[] = [];
  for (const target of post.targets) {
    if (target === "TG") {
      const kind = await telegramKind(tenantId, post, at);
      if (kind) out.push({ target, kind });
      continue;
    }
    // Meta's tokens cannot be renewed once they have expired; YouTube's can, while there is a refresh token.
    const live = rows.filter((r) => r.provider === PROVIDER[target] && (!r.expiresAt || r.expiresAt > at || ((target === "YT" || target === "TT") && !!r.refreshTokenEncrypted)));
    const asked = [...new Set(post.accounts?.[target] ?? [])];
    const used = asked.length ? live.filter((r) => asked.includes(r.providerAccountId)) : live;
    if (!used.length || used.length < asked.length) out.push({ target, kind: "reconnect" });
    else if (!asked.length && live.length > 1) out.push({ target, kind: "account" });
    else if (history) {
      // Connecting again, or a post that worked, touches the row: only a refusal after that still counts.
      for (const r of used) {
        const failures = await db.auditLog.findMany({
          where: {
            tenantId,
            action: "app.publish_failed",
            createdAt: { gt: r.updatedAt },
            AND: [{ metadata: { path: ["target"], equals: target } }, ...(asked.length ? [{ metadata: { path: ["accountId"], equals: r.providerAccountId } }] : [])],
          },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { metadata: true },
        });
        // A post that names no account has only this one to go to: what happened to another account (one that was removed, say) says nothing about it.
        const notes = failures.map((f) => f.metadata as { error?: unknown; accountId?: unknown } | null);
        const error = notes.find((n) => !n?.accountId || n.accountId === r.providerAccountId)?.error;
        if (typeof error === "string" && classifyFailure(error) === "reconnect") {
          out.push({ target, kind: "reconnect" });
          break;
        }
      }
    }
  }
  return out;
}

type Sort = "jpeg" | "image" | "heic" | "mp4" | "webm" | "other";

/** What a file is by its first bytes, whatever its name says. */
export function sortOf(b: Uint8Array): Sort {
  const at = (i: number, text: string) => [...text].every((c, n) => b[i + n] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if ((b[0] === 0x89 && at(1, "PNG")) || at(0, "GIF8") || (at(0, "RIFF") && at(8, "WEBP"))) return "image";
  if (at(4, "ftyp")) return ["heic", "heix", "hevc", "mif1", "msf1", "avif"].some((x) => at(8, x)) ? "heic" : "mp4";
  // A QuickTime file without the ftyp box.
  if (["moov", "mdat", "wide", "free", "skip"].some((x) => at(4, x))) return "mp4";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  return "other";
}

/** Whether the platform can take this file. Instagram is strict (a PNG or WebP is written as a JPEG on the way, ig-fit.ts); for the others only a plain mix-up counts. */
function takes(target: Target, want: PublishMedia["type"], is: Sort): boolean {
  const video = is === "mp4" || is === "webm";
  const picture = is === "jpeg" || is === "image" || is === "heic";
  if (target === "IG") return want === "VIDEO" ? is === "mp4" : is === "jpeg" || is === "image";
  return want === "VIDEO" ? !picture : !video;
}

/** The first bytes of a file of ours: "gone" when storage says it is not there. Throws when storage does not answer (no verdict). */
async function headOf(url: string): Promise<Uint8Array | "gone"> {
  const res = await fetch(url, { headers: { Range: "bytes=0-31" }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404 || res.status === 403 || res.status === 410 || res.status === 416) {
    await res.body?.cancel().catch(() => undefined);
    return "gone";
  }
  if (!res.ok || !res.body) throw new Error(`storage ${res.status}`);
  // One read is enough, also from a host that ignores Range: the rest of a large file is never fetched.
  const reader = res.body.getReader();
  const first = await reader.read();
  await reader.cancel().catch(() => undefined);
  return first.value ?? new Uint8Array();
}

/** The file problems of a post. Only files in our own storage are read. */
export async function fileProblems(tenantId: string, post: PublishInput): Promise<PostProblem[]> {
  const files = mediaOfPost(post.media, post.mediaList);
  if (!files.ok) return post.targets.map((target) => ({ target, kind: "file" }));
  const own = files.items.filter((f) => isOwnBlobUrl(f.url, tenantId));
  const heads = await Promise.all(own.map((f) => headOf(f.url)));
  return post.targets.filter((t) => own.some((f, i) => heads[i] === "gone" || !takes(t, f.type, sortOf(heads[i] as Uint8Array)))).map((target) => ({ target, kind: "file" }));
}

/** Everything that would stop the post, or null when it could not be found out (then nothing is claimed either way). */
export async function postProblems(tenantId: string, post: PublishInput, at: Date, history = false): Promise<PostProblem[] | null> {
  try {
    return [...(await accountProblems(tenantId, post, at, history)), ...(await fileProblems(tenantId, post))];
  } catch {
    return null;
  }
}

/** The clock's look at the posts that are due within the hour. Each post is looked at once and its owner is told once. Never throws. */
export async function checkAhead(now = Date.now()): Promise<{ checked: number; warned: number }> {
  const report = { checked: 0, warned: 0 };
  try {
    const rows = await db.scheduledPost.findMany({
      where: { status: "PENDING", runAt: { gt: new Date(now + TOO_LATE_MS), lte: new Date(now + AHEAD_MS) } },
      orderBy: { runAt: "asc" },
      take: READ,
      select: { id: true, tenantId: true, createdById: true, input: true, runAt: true, updatedAt: true },
    });
    const fresh = rows.filter((r) => !(r.input as unknown as StoredPost).clock).slice(0, BATCH);
    await Promise.allSettled(
      fresh.map(async (r) => {
        const post = r.input as unknown as StoredPost;
        const problems = await postProblems(r.tenantId, post, r.runAt, true);
        if (!problems) return; // not known: the next call looks again
        // Claimed before anything is said, and only while the post is the one that was read (the owner may have changed it meanwhile).
        const claim = await db.scheduledPost.updateMany({
          where: { id: r.id, status: "PENDING", updatedAt: r.updatedAt },
          data: { input: { ...post, clock: { checked: true } } as unknown as Prisma.InputJsonValue },
        });
        if (claim.count !== 1) return;
        report.checked++;
        if (problems.length && (await warnAboutPost(r, problems))) report.warned++;
      }),
    );
  } catch {
    // the posts run at their time all the same
  }
  return report;
}
