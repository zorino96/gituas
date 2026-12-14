// Staff (MEMBER) may post and reply but not delete, hide, or cancel. The app's own server actions
// say the same as the chat's tool list (workspace/tool-access.ts), so the staff role is not wider in the app than in the chat.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ws = vi.hoisted(() => ({ current: { id: "t1", role: "MEMBER", kind: "MERCHANT" } as { id: string; role: string; kind: string } }));
const spies = vi.hoisted(() => ({
  updateMany: vi.fn(async () => ({ count: 1 })),
  deleteIg: vi.fn(async () => ({ ok: true })),
  hideIg: vi.fn(async () => ({ ok: true })),
  auditCreate: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({ db: { scheduledPost: { findFirst: async () => ({ input: {} }), updateMany: spies.updateMany }, auditLog: { create: spies.auditCreate } } }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ws.current) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })), MAX_FAILURES: 5, WINDOW_MS: 1000 }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en", isLang: () => true };
});
vi.mock("@/lib/publishers/instagram-engage", () => ({ deleteIgComment: spies.deleteIg, setCommentHidden: spies.hideIg, replyToComment: vi.fn(async () => ({ ok: true })) }));

import { cancelScheduledAction, updateScheduledAction } from "@/app/app/publish/schedule-actions";
import { deleteCommentAction, setCommentHiddenAction } from "@/app/app/actions";

beforeEach(() => {
  vi.clearAllMocks();
  ws.current = { id: "t1", role: "MEMBER", kind: "MERCHANT" };
});

describe("staff in the app", () => {
  it("cannot delete or hide a comment, nor cancel a queued post", async () => {
    expect((await deleteCommentAction("IG", "c1")).ok).toBe(false);
    expect((await setCommentHiddenAction("IG", "c1", true)).ok).toBe(false);
    expect((await cancelScheduledAction("p1")).ok).toBe(false);
    expect((await updateScheduledAction("p1", { caption: "x" })).ok).toBe(false);
    expect(spies.deleteIg).not.toHaveBeenCalled();
    expect(spies.hideIg).not.toHaveBeenCalled();
    expect(spies.updateMany).not.toHaveBeenCalled();
  });

  it("an admin still can", async () => {
    ws.current = { id: "t1", role: "ADMIN", kind: "MERCHANT" };
    expect((await cancelScheduledAction("p1")).ok).toBe(true);
    expect(spies.updateMany).toHaveBeenCalledTimes(1);
  });
});
