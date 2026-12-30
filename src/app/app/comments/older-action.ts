"use server";

import { loadCommentOutcomes } from "@/lib/shop/state";
import { withAccounts } from "@/lib/oauth/account-scope";
import type { Platform } from "@/lib/merchant/types";
import { accountChoiceFrom, currentWorkspace, loadConnections, loadPosts, type PostsResult } from "../data";

/** The newest posts per platform the Comments screen reads at once, and the most comments of one of them. */
const SCREEN_POSTS = 25;
const PER_POST = 200;

export type OlderComments =
  | { ok: true; posts: PostsResult["posts"]; errors: PostsResult["errors"]; coverage: PostsResult["coverage"]; outcomes: Awaited<ReturnType<typeof loadCommentOutcomes>> }
  | { ok: false };

/**
 * The older posts and their comments, from where the last read stopped (`after`, per platform), of the same accounts the screen shows:
 * when one of them is no longer the one that would be read, nothing is brought, so a reply can never go out from another account.
 */
export async function olderCommentsAction(after: Partial<Record<Platform, string>>, accounts: Partial<Record<Platform, string | undefined>>): Promise<OlderComments> {
  const ws = await currentWorkspace();
  if (!ws) return { ok: false };
  const platforms = (["FB", "IG"] as const).filter((p) => typeof after?.[p] === "string" && after[p]);
  if (!platforms.length) return { ok: false };
  const { choice } = await accountChoiceFrom(ws.id, { fb: accounts?.FB, ig: accounts?.IG });
  return withAccounts(choice, async (): Promise<OlderComments> => {
    const conns = await loadConnections(ws.id);
    if (platforms.some((p) => conns[p === "FB" ? "META_FACEBOOK" : "META_INSTAGRAM"].accountId !== accounts?.[p])) return { ok: false };
    const cursors = Object.fromEntries(platforms.map((p) => [p, after[p]]));
    const { posts, errors, coverage } = await loadPosts(ws.id, conns, SCREEN_POSTS, { after: cursors, deadline: Date.now() + 25_000, maxPerPost: PER_POST });
    const outcomes = await loadCommentOutcomes(
      ws.id,
      posts.flatMap((p) => p.comments.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)])),
    );
    return { ok: true, posts, errors, coverage, outcomes };
  });
}
