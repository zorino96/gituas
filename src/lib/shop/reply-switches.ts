// The two switches of the automatic replies: Store.automationEnabled (comments and messages) and Store.commentRepliesOff (comments alone
// are left out). Pure, so the chat's card, its run and the tests share one rule.

export type ReplyPlace = "comments" | "messages" | "both";

export interface ReplySwitches {
  automationEnabled: boolean;
  commentRepliesOff: boolean;
}

/** How the chat's data says "on, but comments are left alone". */
export const REPLIES_MESSAGES_ONLY = "on for messages only, off for comments";
/** And "only your rules answer" (Store.rulesOnly). */
export const REPLIES_RULES_ONLY = "only your rules answer; the shop's other automatic replies are off";

/**
 * The switches after "turn the replies on/off in this place". Null when it cannot be done: comments are never answered while messages
 * are not (there is no switch for messages alone).
 */
export function replySwitches(now: ReplySwitches, a: { on: boolean; where?: ReplyPlace }): ReplySwitches | null {
  const { automationEnabled: on, commentRepliesOff: off } = now;
  if (a.where === "comments") return a.on ? (on ? { automationEnabled: true, commentRepliesOff: false } : null) : { automationEnabled: on, commentRepliesOff: true };
  if (a.where === "messages") {
    if (a.on) return { automationEnabled: true, commentRepliesOff: on ? off : true };
    return on && !off ? null : { automationEnabled: false, commentRepliesOff: off };
  }
  return { automationEnabled: a.on, commentRepliesOff: a.on ? false : off };
}
