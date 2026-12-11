import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ deleteMany: vi.fn(async (_a: unknown) => ({ count: 3 })) }));
vi.mock("@/lib/db", () => ({ db: { teamInvite: { deleteMany: h.deleteMany } } }));

import { pruneInvites } from "@/lib/workspace/team";

describe("pruneInvites", () => {
  it("deletes only invites that ended more than 30 days ago, never open ones", async () => {
    const now = Date.UTC(2026, 11, 11);
    expect(await pruneInvites(now)).toBe(3);
    const cutoff = new Date(now - 30 * 24 * 3_600_000);
    expect(h.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ expiresAt: { lt: cutoff } }, { acceptedAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } });
  });
});
