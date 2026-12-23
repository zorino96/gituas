import { describe, expect, it, vi } from "vitest";

// C5: a chat whose latest message is a complaint shows as "needs you" on the Messages page.
const rows = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { order: { findMany: vi.fn(async () => []) }, conversationMessage: { findMany: rows } } }));
vi.mock("@/lib/oauth/account-scope", () => ({ withAccounts: (_c: unknown, fn: () => unknown) => fn() }));
vi.mock("@/app/app/account-switcher", () => ({ AccountSwitcher: () => null }));
vi.mock("@/app/app/messages/messages-client", () => ({ MessagesClient: () => null }));
vi.mock("@/app/app/data", () => ({
  requireWorkspace: vi.fn(async () => ({ id: "t1", slug: "shop", whatsappNumber: null })),
  currentWorkspace: vi.fn(),
  accountChoiceFrom: vi.fn(async () => ({ choice: {}, lists: {} })),
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: {}, META_INSTAGRAM: {} })),
  loadConversations: vi.fn(async () => ({ conversations: [{ participantId: "a" }, { participantId: "b" }, { participantId: "c" }, { participantId: "d" }], unreadable: false, errors: [] })),
}));

import MessagesPage from "@/app/app/messages/page";

describe("messages page flags", () => {
  it("maps a complaint to needs_you, the latest message only", async () => {
    rows.mockResolvedValue([
      { authorId: "a", outcomeReason: "complaint" },
      { authorId: "b", outcomeReason: null },
      { authorId: "b", outcomeReason: "complaint" },
      { authorId: "c", outcomeReason: "unclear" },
      { authorId: "d", outcomeReason: "ai_limit" },
    ]);
    const page = await MessagesPage({ searchParams: Promise.resolve({}) });
    const client = (page.props.children as { props: { flags?: Record<string, string> } }[])[1];
    expect(client.props.flags).toEqual({ a: "needs_you", c: "unclear", d: "needs_you" });
  });
});
