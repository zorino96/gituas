// Claude Haiku 5.5 costs five times more for a request whose prompt is over 100,000 tokens (lib/ai/models.ts), and one document
// result is up to 24,000 characters. So a turn that grows towards the line reads its oldest tool results in short. Only the copy
// sent to the model is shortened: the rows saved in the database stay whole.

import type { ChatMsg } from "@/lib/ai/chat";

/** Above this many expected prompt tokens the turn's oldest tool results are shortened. The rest to 100,000 is room for a low estimate. */
export const PROMPT_TARGET_TOKENS = 90_000;
export const SHORT_RESULT_CHARS = 1_500;
export const SHORTENED_MARK = "[shortened: call the tool again if you need the rest]";

/**
 * The messages to send when the prompt is expected to have `expected` tokens. Below the line: the very same list. Above it: the
 * oldest tool results are cut, one by one, until it fits or none is left to cut. Never cut: the results of the last step (after the
 * last message with tool calls) and every message that is not a tool result. Tool results are always of the current turn (earlier
 * turns are written out as plain text, history.ts). The list given is not changed.
 */
export function shortenToolResults(messages: ChatMsg[], expected: number): ChatMsg[] {
  if (expected <= PROMPT_TARGET_TOKENS) return messages;
  let lastStep = messages.length - 1;
  while (lastStep >= 0) {
    const m = messages[lastStep];
    if (m.role === "assistant" && m.tool_calls?.length) break;
    lastStep--;
  }
  let out = messages;
  let left = expected;
  for (let i = 0; i < lastStep && left > PROMPT_TARGET_TOKENS; i++) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    // Never half of a surrogate pair (an emoji): a provider may refuse the whole request for it.
    const code = m.content.charCodeAt(SHORT_RESULT_CHARS - 1);
    const end = code >= 0xd800 && code <= 0xdbff ? SHORT_RESULT_CHARS - 1 : SHORT_RESULT_CHARS;
    const short = `${m.content.slice(0, end)}\n${SHORTENED_MARK}`;
    if (short.length >= m.content.length) continue;
    // What is saved is counted low (4 characters a token), so that "it fits" is not said too early.
    left -= Math.floor((m.content.length - short.length) / 4);
    if (out === messages) out = messages.slice();
    out[i] = { ...m, content: short };
  }
  return out;
}
