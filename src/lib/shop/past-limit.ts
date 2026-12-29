// A comment on a post outside the two post limits of the gate (gate.ts): the plan's newest posts and the days a post is answered
// for. Owner, 2026-12-29: with a live MCP Unlimited the owner's standing rules answer on ALL posts. Price and AI allowance unchanged.
// Only the rules: the shop's own automatic replies keep both limits. Pure: the pipeline loads the rules and asks about the plan.

import { gate, type GateInput, type GateReason } from "./gate";
import type { RuleRecord } from "./rules/engine";
import { matchKeywords, namedPost } from "./rules/match";
import { isStopRequest } from "./rules/optout";
import { actionsOf } from "./rules/spec";
import type { RulePlatform } from "./rules/types";

export type PostLimit = "post_slots" | "post_expired";
export const isPostLimit = (r: GateReason): r is PostLimit => r === "post_slots" || r === "post_expired";

export type PastLimit =
  /** The limits are not what stops this comment: it ends as the gate says. */
  | { do: "stop" }
  /** It ends as the gate says; the rules that would have met it get a line in their log saying why. */
  | { do: "note"; reason: PostLimit }
  /** Only the owner's rules may act. `limited`: this author was already answered on this post today. */
  | { do: "rules"; reason: PostLimit; limited: boolean };

/**
 * What a post limit means for this comment. Everything else that stops a rule still does: the gate is asked again with only the two
 * limits lifted (the shop's stop date, a paused chat and the day's cap come after them and would otherwise never be looked at).
 */
export function pastLimit(i: GateInput, unlimited: boolean): PastLimit {
  const g = gate(i);
  if (g.ok || !isPostLimit(g.reason) || !i.post) return { do: "stop" };
  const rest = gate({ ...i, post: { ...i.post, activeUntil: new Date(i.now.getTime() + 1) }, postSlots: null });
  if (!rest.ok && rest.reason !== "author_limit") return { do: "stop" };
  return unlimited ? { do: "rules", reason: g.reason, limited: !rest.ok } : { do: "note", reason: g.reason };
}

export interface PastComment {
  platform: RulePlatform;
  postIds: readonly string[];
  text: string;
  limited: boolean;
  /** The comment is older than Meta's 7 days for a private reply. */
  privateClosed?: boolean;
  /** A shop outside Iraq (rules/optout.ts). */
  outside?: boolean;
  /** A chat message instead of a comment (a rules-only shop, pipeline.ts), and whether it is a voice note's transcript. */
  channel?: "dm";
  viaVoice?: boolean;
}

/**
 * Whether an ACTIVE rule could act on this comment, judged by what costs nothing: the channel, the platform, the named post, the
 * owner's words, and something left to do (no reply goes to a limited author, after the private reply's 7 days, or to a person who
 * asks us to stop). A rule that also asks for a kind or a topic may still say no after the AI has labelled the comment.
 */
export function couldAct(rule: Pick<RuleRecord, "spec">, c: PastComment): boolean {
  const t = rule.spec.trigger;
  if (t.channel !== (c.channel ?? "comment") || !t.platforms.includes(c.platform)) return false;
  if (c.viaVoice && !t.viaVoice) return false;
  if (t.posts && !namedPost(t, c.platform, c.postIds)) return false;
  if (t.keywords && !matchKeywords(c.text, t.keywords).matched) return false;
  const { reply, flag } = actionsOf(rule.spec);
  return !!flag || (!!reply && !c.limited && !c.privateClosed && !isStopRequest(c.text, c.outside));
}
