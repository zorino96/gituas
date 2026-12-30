import type { CommentState, MComment, MPost, MReply } from "./types";

const when = (r: MReply) => Date.parse(r.createdAt ?? "") || 0;

/**
 * What a buyer wrote under the shop's last reply, if anything: that thread still waits. A reply whose writer Instagram does not name
 * may be the shop's own, so it does not count there; Facebook always names the Page, so an unnamed one is a buyer's.
 */
export function followUp(c: MComment): MReply | undefined {
  if (c.hidden || c.fromUs) return undefined;
  const replies = [...c.replies].sort((a, b) => when(a) - when(b));
  const ours = replies.map((r) => r.fromUs).lastIndexOf(true);
  if (ours < 0) return undefined;
  return replies.slice(ours + 1).reverse().find((r) => !r.fromUs && !r.hidden && (c.platform === "FB" || !!r.author));
}

/** Hidden wins over answered: a hidden comment needs no reply, whatever its thread holds. */
export function commentState(c: MComment): CommentState {
  if (c.hidden) return "hidden";
  if (c.fromUs) return "answered";
  return c.replies.some((r) => r.fromUs) && !followUp(c) ? "answered" : "unanswered";
}

export function countStates(posts: MPost[]): Record<CommentState, number> {
  const n: Record<CommentState, number> = { unanswered: 0, answered: 0, hidden: 0 };
  for (const p of posts) for (const c of p.comments) n[commentState(c)]++;
  return n;
}

/** Posts that drew the most comments first; newer first on a tie. */
export function rankPosts(posts: MPost[], n = 5): MPost[] {
  return [...posts]
    .sort((a, b) => b.commentCount - a.commentCount || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, n);
}
