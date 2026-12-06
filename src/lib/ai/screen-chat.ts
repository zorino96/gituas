// The danger filter (./screen.ts) for a whole conversation, as the chat sends it to a provider.
//
//  - This turn's words of the person (the last "user" message, attachments' text included): a blocked one is refused with ScreenBlocked.
//  - Everything older (an earlier "user" message, an answer, what a tool returned: a buyer's words, a feed) is not the person's request
//    of this turn, so it never stops the person: a part that matches is replaced by "[removed]" in the copy that goes to the provider.
//    The stored thread is untouched.
//  - "system" is our own text and is not looked at.

import type { Lang } from "@/lib/i18n/lang";
import type { ChatMsg } from "./chat";
import { screenOrThrow, screenText } from "./screen";

const REMOVED = "[removed]";

/** The words of one message (the text parts of a user message with pictures and files). */
function wordsOf(m: ChatMsg): string {
  if (m.role === "system") return "";
  if (m.role === "user" && Array.isArray(m.content)) return m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n");
  return typeof m.content === "string" ? m.content : "";
}

function redacted(m: ChatMsg): ChatMsg {
  if (m.role === "user" && Array.isArray(m.content)) return { role: "user", content: m.content.map((p) => (p.type === "text" ? { ...p, text: REMOVED } : p)) };
  if (m.role === "user") return { role: "user", content: REMOVED };
  if (m.role === "assistant") return { ...m, content: REMOVED };
  if (m.role === "tool") return { ...m, content: REMOVED };
  return m;
}

/** The conversation as it may go to a provider. Throws ScreenBlocked when this turn's words of the person are blocked. */
export async function screenChatMessages(messages: ChatMsg[], o: { tenantId?: string; lang?: Lang }): Promise<ChatMsg[]> {
  let last = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      last = i;
      break;
    }
  }
  if (last >= 0) {
    const mine = wordsOf(messages[last]);
    if (mine) await screenOrThrow(mine, { surface: "chat", tenantId: o.tenantId, lang: o.lang });
  }
  let out: ChatMsg[] | null = null;
  messages.forEach((m, i) => {
    if (i === last) return;
    const w = wordsOf(m);
    if (!w || screenText(w).ok) return;
    out ??= messages.slice();
    out[i] = redacted(m);
  });
  return out ?? messages;
}
