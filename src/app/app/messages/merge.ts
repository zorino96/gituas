// Putting a newly read page into the list the screen already shows.
import type { MConversation, MMessage } from "@/lib/merchant/types";

export const chatKey = (c: MConversation) => `${c.platform}-${c.id}`;

/** A message the screen added by itself after a send, until the platform's own copy arrives. */
export const isLocal = (m: MMessage) => m.id.startsWith("local-");

const time = (iso?: string) => Date.parse(iso ?? "") || 0;

/** The platform's copy of a message sent from here: the same words (a picture or video has none), not much before the send. */
const isCopyOf = (real: MMessage, local: MMessage) =>
  real.fromUs && time(real.createdAt) >= time(local.createdAt) - 10 * 60_000 && (real.text === local.text || !real.text);

/** Every message of both reads once, oldest first; what was sent from here stays at the end until the platform lists it. */
export function mergeMessages(shown: MMessage[], fresh: MMessage[]): MMessage[] {
  const byId = new Map([...shown, ...fresh].map((m) => [m.id, m]));
  const all = [...byId.values()];
  const real = all.filter((m) => !isLocal(m)).sort((a, b) => time(a.createdAt) - time(b.createdAt));
  return [...real, ...all.filter((m) => isLocal(m) && !real.some((r) => isCopyOf(r, m)))];
}

/** A chat in both is taken as just read (with the messages already loaded); one only shown stays. Newest first. */
export function mergeConversations(shown: MConversation[], fresh: MConversation[]): MConversation[] {
  const byKey = new Map(shown.map((c) => [chatKey(c), c]));
  for (const c of fresh) {
    const old = byKey.get(chatKey(c));
    // Who the other person is comes from their messages: the newest few may all be the shop's own.
    byKey.set(chatKey(c), old ? { ...c, participantId: c.participantId ?? old.participantId, participantName: c.participantName ?? old.participantName, messages: mergeMessages(old.messages, c.messages) } : c);
  }
  return [...byKey.values()].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}
