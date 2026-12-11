import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTeamDb } from "./fake-team-db";

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock("@/lib/db", () => ({ db: new Proxy({}, { get: (_t, k) => h.db[k as string] }) }));

import { resetRateForTests } from "@/lib/mcp/rate";
import { acceptInvite, createInvite, INVITE_TTL_MS, listTeam, normalizeEmail, peekInvite, revokeInvite } from "@/lib/workspace/team";

let f: ReturnType<typeof fakeTeamDb>;
const owner = { userId: "u-owner", role: "OWNER" as const };
const admin = { userId: "u-admin", role: "ADMIN" as const };
const staff = { userId: "u-staff", role: "MEMBER" as const };

beforeEach(() => {
  resetRateForTests();
  f = fakeTeamDb();
  h.db = f.db;
  f.data.tenants.push({ id: "t1", name: "Shop One", ownerId: "u-owner" });
  f.data.users.push(
    { id: "u-owner", name: "Owner", email: "owner@x.com", emailVerified: new Date() },
    { id: "u-admin", name: "Admin", email: "admin@x.com", emailVerified: new Date() },
    { id: "u-staff", name: "Staff", email: "staff@x.com", emailVerified: new Date() },
    { id: "u-new", name: "New", email: "new@x.com", emailVerified: new Date() },
    { id: "u-unver", name: "Unver", email: "pending@x.com", emailVerified: null },
  );
  f.data.memberships.push(
    { id: "m1", tenantId: "t1", userId: "u-owner", role: "OWNER" },
    { id: "m2", tenantId: "t1", userId: "u-admin", role: "ADMIN" },
    { id: "m3", tenantId: "t1", userId: "u-staff", role: "MEMBER" },
  );
});

const mk = async (over: Record<string, unknown> = {}) => {
  const r = await createInvite({ tenantId: "t1", by: owner, role: "MEMBER", ...over });
  if (!r.ok) throw new Error(r.error);
  return r.invite;
};

describe("creating an invite", () => {
  it("stores only the hash, valid 7 days, and returns the raw token once", async () => {
    const inv = await mk();
    expect(inv.token).toMatch(/^gi_[\w-]{43}$/);
    const row = f.data.invites[0];
    expect(row.tokenHash).not.toContain(inv.token);
    expect(JSON.stringify(row)).not.toContain(inv.token);
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(INVITE_TTL_MS - 5000);
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(INVITE_TTL_MS);
    expect(f.data.audit.at(-1)).toMatchObject({ action: "team.invite", userId: "u-owner" });
  });
  it("lets an owner or an admin invite, never staff", async () => {
    expect((await createInvite({ tenantId: "t1", by: admin, role: "MEMBER" })).ok).toBe(true);
    expect(await createInvite({ tenantId: "t1", by: staff, role: "MEMBER" })).toEqual({ ok: false, error: "forbidden" });
  });
  it("refuses OWNER and unknown roles, and a bad e-mail", async () => {
    expect(await createInvite({ tenantId: "t1", by: owner, role: "OWNER" })).toEqual({ ok: false, error: "bad_role" });
    expect(await createInvite({ tenantId: "t1", by: owner, role: "x" })).toEqual({ ok: false, error: "bad_role" });
    expect(await createInvite({ tenantId: "t1", by: owner, role: "MEMBER", email: "not-an-email" })).toEqual({ ok: false, error: "bad_email" });
  });
  it("refuses an e-mail that already belongs to a member", async () => {
    expect(await createInvite({ tenantId: "t1", by: owner, role: "MEMBER", email: "Staff@X.com" })).toEqual({ ok: false, error: "already_member" });
  });
  it("case-folds the e-mail", () => {
    expect(normalizeEmail("  New@X.COM ")).toBe("new@x.com");
    expect(normalizeEmail("nope")).toBeNull();
  });
});

describe("accepting", () => {
  it("makes the person a member with the invited role and logs who", async () => {
    const inv = await mk({ role: "ADMIN" });
    const r = await acceptInvite({ token: inv.token, userId: "u-new" });
    expect(r).toMatchObject({ ok: true, tenantId: "t1", role: "ADMIN", already: false });
    expect(f.data.memberships.find((m) => m.userId === "u-new")).toMatchObject({ role: "ADMIN", invitedById: "u-owner" });
    expect(f.data.audit.at(-1)).toMatchObject({ action: "team.join", userId: "u-new" });
  });
  it("is single use", async () => {
    const inv = await mk();
    expect((await acceptInvite({ token: inv.token, userId: "u-new" })).ok).toBe(true);
    expect(await acceptInvite({ token: inv.token, userId: "u-unver" })).toEqual({ ok: false, reason: "used" });
  });
  it("refuses an expired invite", async () => {
    const inv = await mk();
    f.data.invites[0].expiresAt = new Date(Date.now() - 1000);
    expect(await acceptInvite({ token: inv.token, userId: "u-new" })).toEqual({ ok: false, reason: "expired" });
    expect(f.data.memberships.some((m) => m.userId === "u-new")).toBe(false);
  });
  it("refuses a revoked invite", async () => {
    const inv = await mk();
    expect((await revokeInvite({ tenantId: "t1", by: owner, inviteId: inv.id })).ok).toBe(true);
    expect(await acceptInvite({ token: inv.token, userId: "u-new" })).toEqual({ ok: false, reason: "revoked" });
  });
  it("refuses a made-up token", async () => {
    expect(await acceptInvite({ token: "gi_" + "a".repeat(43), userId: "u-new" })).toEqual({ ok: false, reason: "invalid" });
    expect(await acceptInvite({ token: 5, userId: "u-new" })).toEqual({ ok: false, reason: "invalid" });
  });
  it("binds an e-mail invite to that verified address", async () => {
    const inv = await mk({ email: "new@x.com" });
    expect(await acceptInvite({ token: inv.token, userId: "u-staff" })).toEqual({ ok: false, reason: "wrong_email" });
    expect(f.data.invites[0].acceptedAt ?? null).toBeNull();
    expect((await acceptInvite({ token: inv.token, userId: "u-new" })).ok).toBe(true);
  });
  it("does not accept an unverified address even when it matches", async () => {
    const inv = await mk({ email: "pending@x.com" });
    expect(await acceptInvite({ token: inv.token, userId: "u-unver" })).toEqual({ ok: false, reason: "wrong_email" });
  });
  it("lets any signed-in account use a link-only invite", async () => {
    const inv = await mk();
    expect((await acceptInvite({ token: inv.token, userId: "u-unver" })).ok).toBe(true);
  });
  it("never lowers an existing role, and an owner stays owner", async () => {
    const a = await mk({ role: "MEMBER" });
    expect(await acceptInvite({ token: a.token, userId: "u-admin" })).toMatchObject({ ok: true, role: "ADMIN", already: true });
    const b = await mk({ role: "ADMIN" });
    expect(await acceptInvite({ token: b.token, userId: "u-owner" })).toMatchObject({ ok: true, role: "OWNER", already: true });
    const c = await mk({ role: "ADMIN" });
    expect(await acceptInvite({ token: c.token, userId: "u-staff" })).toMatchObject({ ok: true, role: "ADMIN" });
  });
  it("slows down guessing", async () => {
    let last: unknown;
    for (let i = 0; i < 12; i++) last = await acceptInvite({ token: "gi_" + "b".repeat(43), userId: "u-new" });
    expect(last).toEqual({ ok: false, reason: "rate" });
  });
});

describe("revoking, peeking and the list", () => {
  it("revokes only open invites of this workspace, and only for managers", async () => {
    const inv = await mk();
    expect(await revokeInvite({ tenantId: "t1", by: staff, inviteId: inv.id })).toEqual({ ok: false, error: "forbidden" });
    expect(await revokeInvite({ tenantId: "other", by: owner, inviteId: inv.id })).toEqual({ ok: false, error: "not_found" });
    expect((await revokeInvite({ tenantId: "t1", by: admin, inviteId: inv.id })).ok).toBe(true);
    expect(await revokeInvite({ tenantId: "t1", by: admin, inviteId: inv.id })).toEqual({ ok: false, error: "not_found" });
  });
  it("peeking does not use the invite up", async () => {
    const inv = await mk({ role: "ADMIN" });
    const p = await peekInvite(inv.token);
    expect(p).toMatchObject({ ok: true, invite: { workspaceName: "Shop One", role: "ADMIN", inviterName: "Owner" } });
    expect(f.data.invites[0].acceptedAt ?? null).toBeNull();
  });
  it("shows members to everyone and open invites only to managers", async () => {
    await mk();
    const asOwner = await listTeam("t1", owner);
    expect(asOwner.members).toHaveLength(3);
    expect(asOwner.invites).toHaveLength(1);
    const asStaff = await listTeam("t1", staff);
    expect(asStaff.members).toHaveLength(3);
    expect(asStaff.invites).toHaveLength(0);
    expect(asStaff.canManage).toBe(false);
  });
});
