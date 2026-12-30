import { describe, expect, it } from "vitest";
import { mergeConversations, mergeMessages } from "@/app/app/messages/merge";
import { INBOX_MORE_WORDS } from "@/lib/i18n/inbox-more-words";
import type { MConversation, MMessage } from "@/lib/merchant/types";

const msg = (id: string, minute: number, fromUs = false, text = id): MMessage => ({ id, text, fromUs, createdAt: new Date(Date.UTC(2026, 11, 29, 10, minute)).toISOString() });
const chat = (id: string, hour: number, over: Partial<MConversation> = {}): MConversation => ({ platform: "IG", id, participantId: `p-${id}`, messages: [msg(`${id}-1`, 1)], withinWindow: true, updatedAt: `2026-12-29T${String(hour).padStart(2, "0")}:00:00Z`, ...over });

describe("adding a page to the list", () => {
  it("each chat once by platform and id, newest first", () => {
    const out = mergeConversations([chat("a", 9), chat("b", 8)], [chat("b", 8), chat("c", 7), chat("a", 6, { platform: "FB" })]);
    expect(out.map((c) => `${c.platform}-${c.id}`)).toEqual(["IG-a", "IG-b", "IG-c", "FB-a"]);
  });

  it("keeps a message sent from here until the platform lists it, and then shows it once", () => {
    const sent = msg("local-1", 5, true, "yes");
    expect(mergeMessages([msg("1", 1), sent], [msg("1", 1)]).map((m) => m.id)).toEqual(["1", "local-1"]);
    expect(mergeMessages([msg("1", 1), sent], [msg("1", 1), msg("2", 5, true, "yes")]).map((m) => m.id)).toEqual(["1", "2"]);
  });

  it("keeps the older messages already loaded and the person's name when the chat is read again", () => {
    const shown = chat("a", 9, { participantName: "sara", messages: [msg("old", 0), msg("new", 2)] });
    const [out] = mergeConversations([shown], [chat("a", 10, { participantId: undefined, messages: [msg("new", 2), msg("newer", 3, true)] })]);
    expect(out.messages.map((m) => m.id)).toEqual(["old", "new", "newer"]);
    expect(out.participantName).toBe("sara");
    expect(out.participantId).toBe("p-a");
  });
});

describe("the words", () => {
  it("are there in all three languages", () => {
    const keys = Object.keys(INBOX_MORE_WORDS.en).sort();
    for (const w of Object.values(INBOX_MORE_WORDS)) expect(Object.keys(w).sort()).toEqual(keys);
  });
});
