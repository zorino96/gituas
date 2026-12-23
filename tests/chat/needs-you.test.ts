import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit C5: a complaint is the owner's to answer, in every "needs you" count and mark, not only the Messages page and the Telegram inbox.
const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  order: { findMany: vi.fn(async () => []) },
  conversationMessage: { findMany: vi.fn() },
  telegramContact: { findMany: vi.fn(async () => []) },
  threadPause: { findMany: vi.fn(async () => []) },
  outboxJob: { findMany: vi.fn(async () => []) },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: vi.fn(async () => null),
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true }, META_INSTAGRAM: { connected: false } })),
  loadConversations: vi.fn(async () => ({ conversations: [{ participantId: "a" }, { participantId: "b" }], unreadable: 0, errors: [] })),
  loadInsights: vi.fn(),
  loadPosts: vi.fn(),
  loadYouTube: vi.fn(),
}));

import { countTelegramNeedYou } from "@/app/app/telegram/today-tile";
import { telegramReadTools } from "@/lib/chat/tools/more-tg-read";
import { readConversations } from "@/lib/chat/tools/reads-live";
import { loadWaChats } from "@/lib/chat/tools/reads-wa-live";
import type { ReadTool, ToolCtx } from "@/lib/chat/types";

const row = (authorId: string, outcomeReason: string | null) => ({ id: `m_${authorId}`, direction: "INBOUND", content: "x", authorId, authorName: null, createdAt: new Date(), outcomeReason, audioUrl: null, referral: null });

beforeEach(() => {
  h.conversationMessage.findMany.mockResolvedValue([row("a", "complaint"), row("b", null)]);
});

describe("a complaint needs the owner", () => {
  it("on the Today tile", async () => {
    expect(await countTelegramNeedYou("s1")).toBe(1);
  });

  it("in list_telegram_chats", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "42" });
    const tool = telegramReadTools.find((t) => t.name === "list_telegram_chats") as ReadTool;
    const ctx: ToolCtx = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 30_000 };
    const r = await tool.run(ctx, { needs_you_only: true });
    expect((r.data as { chats: { chat_id: string }[] }).chats.map((c) => c.chat_id)).toEqual(["a"]);
  });

  it("in the Messenger and Instagram conversations the chat reads", async () => {
    const r = await readConversations("t1", Date.now() + 30_000);
    expect(r.ok && r.flags).toEqual({ a: "needs_you" });
  });

  it("in the WhatsApp chats the chat reads", async () => {
    const chats = await loadWaChats({ id: "s1", tenantId: "t1", waPhoneNumberId: "1" });
    expect(Object.fromEntries(chats.map((c) => [c.buyerId, c.flag]))).toEqual({ a: "needs_you", b: undefined });
  });
});
