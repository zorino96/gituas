// One turn of a scheduled post on the clock. A post may need several turns: a platform that was busy is asked again by itself (only that
// platform, with a growing pause, a fixed number of times), and an Instagram video still being prepared is waited for instead of being
// called published. What each platform answered so far is kept in the row's own input under `clock`, so no turn repeats a platform that
// worked, and the owner hears about the post once: when nothing is left to wait for.
//
// What may be repeated is decided in one place, src/lib/publishers/failure.ts: only a failure that is certain to have published nothing.

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ar } from "@/lib/i18n/ar";
import { ckb, type Dict } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { publishForWorkspace, type PublishInput, type PublishOutcome } from "@/lib/merchant/publish-core";
import { storyProblem } from "@/lib/merchant/story";
import { noteFault } from "@/lib/ops/fault-words";
import { ACCOUNT_UNREAD, classifyFailure, CUT_OFF } from "@/lib/publishers/failure";
import { ownerUiLang } from "@/lib/workspace/outside";

const MINUTE = 60_000;
/** The pauses before the second, third and fourth try. All of them fit in half an hour: the health check counts a failure that was posted again within that time as fixed. */
export const RETRY_PAUSES_MS = [2 * MINUTE, 7 * MINUTE, 16 * MINUTE];
/** How soon the clock looks again at a post that only waits for Instagram to finish a video (instagram-finish.ts publishes it, or gives up after six hours). */
const PARKED_LOOK_MS = 2 * MINUTE;
/** A parked container claimed for publishing this long ago was cut off in the middle. */
const PARKED_STUCK_MS = 15 * MINUTE;

/** What the clock remembers about a post, inside its stored input. Changing the post writes the input anew, so it starts fresh. */
export interface PostClock {
  /** How many times the post was sent to the platforms. */
  tries?: number;
  /** The last answer of every platform (and account). */
  outcomes?: PublishOutcome[];
  /** The post was looked at before its time (precheck.ts). */
  checked?: true;
  /** Set while a try waits and a platform may have the post already: the post's own Facebook video choice, whose place holds SEALED. */
  sealed?: { fbVideo?: PublishInput["fbVideo"] };
}
/**
 * The version of the app before this clock does not know `clock` and would send a waiting post to every platform again (after a rollback).
 * It refuses a post with an unknown Facebook video format before anything is sent, so that is what such a row holds. postOf() takes it off.
 */
const SEALED = "WAITS_FOR_ITS_NEXT_TRY";
export type StoredPost = PublishInput & { clock?: PostClock };

export type Turn =
  | { wait: false; status: "DONE" | "FAILED"; lastError: string | null; outcomes?: PublishOutcome[]; tries: number }
  | { wait: true; at: Date; lastError: string; outcomes: PublishOutcome[]; tries: number };

const sameAccount = (a: PublishOutcome, b: PublishOutcome) => a.target === b.target && (a.accountId ?? "") === (b.accountId ?? "");
const failed = (o: PublishOutcome) => !o.ok && !o.pending;
const passes = (o: PublishOutcome) => failed(o) && classifyFailure(o.error) === "passes_by_itself";
const triesLeft = (tries: number) => tries <= RETRY_PAUSES_MS.length;

/** A post that has begun: part of it is out or may be, or Instagram holds it. It is not changed any more (a changed post is sent everywhere anew). */
export const hasBegun = (input: unknown): boolean => ((input as StoredPost | null)?.clock?.outcomes ?? []).some((o) => o.ok || o.pending || classifyFailure(o.error) === "maybe_published");

/** What comes next, from the answers so far. */
function next(outcomes: PublishOutcome[], tries: number, now: number): Turn {
  const lines = outcomes.filter((o) => !o.ok).map((o) => `${o.target}: ${o.error ?? "failed"}`);
  const again = triesLeft(tries) && outcomes.some(passes);
  if (again || outcomes.some((o) => o.pending)) {
    const out = outcomes.filter((o) => o.ok).map((o) => o.target);
    const pause = again ? RETRY_PAUSES_MS[Math.max(0, tries - 1)] : PARKED_LOOK_MS;
    return { wait: true, at: new Date(now + pause), outcomes, tries, lastError: [`Not failed: it goes on by itself at this time.${out.length ? ` Already out on ${out.join(", ")}.` : ""}`, ...lines].join(" | ").slice(0, 1000) };
  }
  return { wait: false, status: outcomes.some((o) => o.ok) ? "DONE" : "FAILED", outcomes, tries, lastError: lines.length ? lines.join(" | ").slice(0, 1000) : null };
}

/** What became of a post Instagram was still preparing. Read only: instagram-finish.ts publishes it, and nothing here sends it a second time. */
async function settleParked(tenantId: string, o: PublishOutcome, now: number): Promise<PublishOutcome> {
  if (!o.pending || !o.containerId) return o;
  const row = await db.igPending.findFirst({ where: { tenantId, containerId: o.containerId }, select: { status: true, mediaId: true, lastError: true, updatedAt: true } });
  const { pending: _pending, containerId: _container, error: _error, ...rest } = o;
  if (row?.status === "DONE") return { ...rest, ok: true, ...(row.mediaId ? { externalId: row.mediaId } : {}) };
  if (row?.status === "WAITING" || (row?.status === "PUBLISHING" && now - row.updatedAt.getTime() < PARKED_STUCK_MS)) return o;
  return { ...rest, ok: false, error: row?.status === "FAILED" && row.lastError ? row.lastError : "Instagram did not answer the publish call — check the account before posting again" };
}

/** The post without the clock's notes, as the publish core takes it. */
export function postOf(stored: StoredPost): PublishInput {
  const { clock, ...post } = stored;
  if (!clock?.sealed) return post;
  const { fbVideo: _seal, ...rest } = post;
  return { ...rest, ...(clock.sealed.fbVideo ? { fbVideo: clock.sealed.fbVideo } : {}) };
}

/** The post for these platforms and accounts only. */
function onlyFor(post: PublishInput, todo: PublishOutcome[]): PublishInput {
  const targets = [...new Set(todo.map((o) => o.target))];
  const accounts = Object.fromEntries(targets.map((t) => [t, todo.flatMap((o) => (o.target === t && o.accountId ? [o.accountId] : []))]).filter(([, ids]) => ids.length));
  const { accounts: _accounts, ...rest } = post;
  return { ...rest, targets, ...(Object.keys(accounts).length ? { accounts } : {}) };
}

/** The words of the language the owner uses: a failed post is explained in it. Sorani when nothing is remembered. */
export async function postWords(tenantId: string): Promise<Dict> {
  return { ckb, ar, en }[await ownerUiLang(tenantId)];
}

/** Publishes what is still to be published and says whether the post is finished or goes on later. `surfaceColumn` wins over the input (old rows have neither). */
export async function runScheduledPost(row: { tenantId: string; input: unknown; surface?: string | null }, now = Date.now()): Promise<Turn> {
  const stored = (row.input ?? {}) as StoredPost;
  const refuse = (lastError: string): Turn => ({ wait: false, status: "FAILED", lastError, tries: 0 });
  // The surface is passed through explicitly, so a Story row is published as a Story whichever of the two holds it.
  const post: PublishInput = row.surface === "STORY" || stored.surface === "STORY" ? { ...postOf(stored), surface: "STORY" } : postOf(stored);
  const t = await postWords(row.tenantId);
  if (!Array.isArray(post.targets)) return refuse(t.publish.blockPickTarget);
  // A Story that cannot go out as one (TikTok / YouTube target, no media) fails here: it must never become a normal post.
  const problem = post.surface === "STORY" ? storyProblem(post.targets, post.media, t.actions.publish) : null;
  if (problem) return refuse(problem);
  if (post.targets.includes("TT")) return refuse(t.actions.publish.noTiktokSchedule);

  const before = stored.clock?.outcomes ?? [];
  const tries = stored.clock?.tries ?? 0;
  // When the parked rows cannot be read they are left as they were, and looked at again later.
  const known = await Promise.all(before.map((o) => settleParked(row.tenantId, o, now).catch(() => o)));
  const todo: PublishOutcome[] = known.length
    ? triesLeft(tries)
      ? known.filter(passes)
      : []
    : [...new Set(post.targets)].flatMap((target): PublishOutcome[] => {
        const ids = [...new Set(post.accounts?.[target] ?? [])];
        return ids.length ? ids.map((accountId) => ({ target, accountId, ok: false })) : [{ target, ok: false }];
      });
  if (!todo.length) return next(known, tries, now);

  // The post was authorised when it was scheduled, so it runs as the owner.
  const answer = await publishForWorkspace({ id: row.tenantId, role: "OWNER" }, known.length ? onlyFor(post, todo) : post, ...(t === ckb ? ([] as const) : ([t] as const))).catch(
    // Everything that reaches a platform is settled inside the core, so a throw comes from before that: nothing was sent.
    (): PublishOutcome[] => {
      noteFault("scheduled", "publish threw", row.tenantId);
      return todo.map((o) => ({ ...o, error: ACCOUNT_UNREAD }));
    },
  );
  if (!Array.isArray(answer)) {
    if (!known.length) return refuse(answer.error);
    return next([...known.filter((o) => !todo.includes(o)), ...todo.map((o) => ({ ...o, error: answer.error }))], tries + 1, now);
  }
  return next([...known.filter((o) => !todo.some((x) => x === o || sameAccount(x, o))), ...answer], tries + 1, now);
}

/** The turn that was cut off in the middle (the server stopped): what was being sent may be out, so it is never sent again. The rest stands. */
export function cutOffTurn(input: unknown, now = Date.now(), words: string = CUT_OFF): Turn {
  const { outcomes = [], tries = 0 } = (input as StoredPost | null)?.clock ?? {};
  if (!outcomes.length) return { wait: false, status: "FAILED", lastError: words, tries };
  return next(outcomes.map((o) => (triesLeft(tries) && passes(o) ? { ...o, error: words } : o)), tries + 1, now);
}

/** A turn as the columns of its row. A post that waits is PENDING again with the time of its next turn. */
export function turnData(input: unknown, turn: Turn): Prisma.ScheduledPostUpdateInput {
  const stored = input as StoredPost;
  const json = (v: unknown) => v as Prisma.InputJsonValue;
  const post = postOf(stored ?? ({} as StoredPost));
  if (turn.wait) {
    // Nothing is out anywhere when every platform was only busy: such a post may be sent whole by any version.
    const seal = turn.outcomes.every(passes) ? {} : { sealed: post.fbVideo ? { fbVideo: post.fbVideo } : {} };
    return {
      status: "PENDING",
      runAt: turn.at,
      lastError: turn.lastError,
      input: json({ ...post, ...(seal.sealed ? { fbVideo: SEALED } : {}), clock: { checked: true, tries: turn.tries, outcomes: turn.outcomes, ...seal } }),
    };
  }
  return {
    status: turn.status,
    lastError: turn.lastError,
    ...(turn.outcomes ? { result: json(turn.outcomes) } : {}),
    // The answers are the result now (the only place the YouTube clean-up looks); how often it was tried stays for the owner's message.
    ...(stored?.clock ? { input: json({ ...post, clock: { tries: turn.tries } }) } : {}),
  };
}
