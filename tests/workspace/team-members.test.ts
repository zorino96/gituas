import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeTeamDb } from "./fake-team-db";

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock("@/lib/db", () => ({ db: new Proxy({}, { get: (_t, k) => h.db[k as string] }) }));

import { changeRole, leaveWorkspace, mayEnter, removeMember, transferOwnership } from "@/lib/workspace/team";
import { teamView } from "@/lib/workspace/team-view";

let f: ReturnType<typeof fakeTeamDb>;
const owner = { userId: "u-owner", role: "OWNER" as const };
const admin = { userId: "u-admin", role: "ADMIN" as const };
const staff = { userId: "u-staff", role: "MEMBER" as const };

beforeEach(() => {
  f = fakeTeamDb();
  h.db = f.db;
  f.data.tenants.push({ id: "t1", name: "Shop One", ownerId: "u-owner" }, { id: "t2", name: "Other", ownerId: "u-staff" });
  f.data.users.push({ id: "u-owner", name: "O", email: "o@x.com" }, { id: "u-admin", name: "A", email: "a@x.com" }, { id: "u-staff", name: "S", email: "s@x.com" });
  f.data.memberships.push(
    { id: "m1", tenantId: "t1", userId: "u-owner", role: "OWNER", createdAt: new Date("2026-01-01") },
    { id: "m2", tenantId: "t1", userId: "u-admin", role: "ADMIN", createdAt: new Date("2026-01-01") },
    { id: "m3", tenantId: "t1", userId: "u-staff", role: "MEMBER", createdAt: new Date("2026-01-01") },
    { id: "m4", tenantId: "t2", userId: "u-staff", role: "OWNER", createdAt: new Date("2026-01-01") },
  );
});

describe("changing a role", () => {
  it("lets an owner or admin move staff and admins, never the owner, never yourself, never to OWNER", async () => {
    expect((await changeRole({ tenantId: "t1", by: owner, userId: "u-staff", role: "ADMIN" })).ok).toBe(true);
    expect(f.data.memberships[2].role).toBe("ADMIN");
    expect((await changeRole({ tenantId: "t1", by: admin, userId: "u-staff", role: "MEMBER" })).ok).toBe(true);
    expect(await changeRole({ tenantId: "t1", by: admin, userId: "u-owner", role: "MEMBER" })).toEqual({ ok: false, error: "owner" });
    expect(await changeRole({ tenantId: "t1", by: admin, userId: "u-admin", role: "MEMBER" })).toEqual({ ok: false, error: "self" });
    expect(await changeRole({ tenantId: "t1", by: owner, userId: "u-staff", role: "OWNER" })).toEqual({ ok: false, error: "bad_role" });
  });
  it("is closed to staff and cannot reach another workspace's people", async () => {
    expect(await changeRole({ tenantId: "t1", by: staff, userId: "u-admin", role: "MEMBER" })).toEqual({ ok: false, error: "forbidden" });
    expect(await changeRole({ tenantId: "t2", by: owner, userId: "u-admin", role: "MEMBER" })).toEqual({ ok: false, error: "not_found" });
  });
});

describe("removing a member ends their access to that workspace only", () => {
  it("deletes the membership and kills tokens, codes, links, pending cards and push for that workspace", async () => {
    f.data.grants.push({ id: "g1", tenantId: "t1", userId: "u-staff", revokedAt: null }, { id: "g2", tenantId: "t2", userId: "u-staff", revokedAt: null });
    f.data.keys.push({ id: "k1", tenantId: "t1", userId: "u-staff", revokedAt: null });
    f.data.codes.push({ id: "c1", tenantId: "t1", userId: "u-staff" });
    f.data.links.push({ id: "l1", tenantId: "t1", userId: "u-staff" });
    f.data.runs.push({ id: "r1", tenantId: "t1", userId: "u-staff", status: "PROPOSED" }, { id: "r2", tenantId: "t1", userId: "u-staff", status: "DONE" });
    f.data.push.push({ id: "p1", tenantId: "t1", userId: "u-staff" }, { id: "p2", tenantId: "t2", userId: "u-staff" });
    expect((await removeMember({ tenantId: "t1", by: admin, userId: "u-staff" })).ok).toBe(true);
    expect(f.data.memberships.some((m) => m.tenantId === "t1" && m.userId === "u-staff")).toBe(false);
    expect(f.data.memberships.some((m) => m.tenantId === "t2" && m.userId === "u-staff")).toBe(true);
    expect(f.data.grants[0].revokedAt).toBeInstanceOf(Date);
    expect(f.data.grants[1].revokedAt).toBeNull();
    expect(f.data.keys[0].revokedAt).toBeInstanceOf(Date);
    expect(f.data.codes).toHaveLength(0);
    expect(f.data.links).toHaveLength(0);
    expect(f.data.runs.map((r) => r.status)).toEqual(["CANCELLED", "DONE"]);
    expect(f.data.push.map((p) => p.id)).toEqual(["p2"]);
    expect(f.data.audit.at(-1)).toMatchObject({ action: "team.remove", userId: "u-admin" });
    expect(await mayEnter("u-staff", "t1")).toBe(false);
    expect(await mayEnter("u-staff", "t2")).toBe(true);
  });
  it("never removes the owner or yourself, and staff cannot remove anyone", async () => {
    expect(await removeMember({ tenantId: "t1", by: admin, userId: "u-owner" })).toEqual({ ok: false, error: "owner" });
    expect(await removeMember({ tenantId: "t1", by: admin, userId: "u-admin" })).toEqual({ ok: false, error: "self" });
    expect(await removeMember({ tenantId: "t1", by: staff, userId: "u-admin" })).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("leaving", () => {
  it("lets staff and admins leave, but not the last owner", async () => {
    expect((await leaveWorkspace({ tenantId: "t1", userId: "u-staff" })).ok).toBe(true);
    expect(await leaveWorkspace({ tenantId: "t1", userId: "u-owner" })).toEqual({ ok: false, error: "last_owner" });
    expect(await leaveWorkspace({ tenantId: "t1", userId: "u-staff" })).toEqual({ ok: false, error: "not_found" });
  });
});

describe("handing the workspace over", () => {
  it("is the owner's only and moves the role and Tenant.ownerId together", async () => {
    expect(await transferOwnership({ tenantId: "t1", by: admin, userId: "u-staff" })).toEqual({ ok: false, error: "forbidden" });
    expect((await transferOwnership({ tenantId: "t1", by: owner, userId: "u-admin" })).ok).toBe(true);
    expect(f.data.tenants[0].ownerId).toBe("u-admin");
    expect(f.data.memberships.find((m) => m.id === "m2")!.role).toBe("OWNER");
    expect(f.data.memberships.find((m) => m.id === "m1")!.role).toBe("ADMIN");
  });
});

describe("the team view", () => {
  it("draws buttons only for what the viewer may do", async () => {
    const asAdmin = await teamView("t1", admin);
    const byId = Object.fromEntries(asAdmin.members.map((m) => [m.userId, m]));
    expect(byId["u-owner"]).toMatchObject({ canRemove: false, canChangeRole: false, canTransfer: false });
    expect(byId["u-staff"]).toMatchObject({ canRemove: true, canChangeRole: true, canTransfer: false });
    expect(byId["u-admin"]).toMatchObject({ isYou: true, canRemove: false });
    expect((await teamView("t1", owner)).members.find((m) => m.userId === "u-staff")!.canTransfer).toBe(true);
    expect((await teamView("t1", staff)).canManage).toBe(false);
    expect((await teamView("t1", owner)).canLeave).toBe(false);
    expect((await teamView("t1", staff)).canLeave).toBe(true);
  });
});
