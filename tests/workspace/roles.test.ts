import { describe, it, expect } from "vitest";
import { can, canUseAssistant, type Permission, type Role } from "@/lib/workspace/roles";

const ROLES: Role[] = ["OWNER", "ADMIN", "MEMBER"];

describe("can", () => {
  it("lets everyone read, draft, publish and engage (the staff post and reply)", () => {
    for (const r of ROLES) {
      for (const p of ["read", "draft", "publish", "engage"] as Permission[]) expect(can(r, p)).toBe(true);
    }
  });
  it("keeps settings and connecting accounts to owners and admins", () => {
    expect(can("OWNER", "configure")).toBe(true);
    expect(can("ADMIN", "configure")).toBe(true);
    expect(can("MEMBER", "configure")).toBe(false);
  });
  it("keeps the owner's own rights to the owner", () => {
    expect(can("OWNER", "team")).toBe(true);
    expect(can("ADMIN", "team")).toBe(false);
    expect(can("MEMBER", "team")).toBe(false);
  });
  it("keeps billing to the owner: an admin cannot pay or change the plan", () => {
    expect(can("OWNER", "billing")).toBe(true);
    expect(can("ADMIN", "billing")).toBe(false);
    expect(can("MEMBER", "billing")).toBe(false);
  });
  it("lets owners and admins manage people, never staff", () => {
    expect(can("OWNER", "members")).toBe(true);
    expect(can("ADMIN", "members")).toBe(true);
    expect(can("MEMBER", "members")).toBe(false);
  });
  it("opens the chat and the AI apps to every member", () => {
    for (const r of ROLES) expect(canUseAssistant(r)).toBe(true);
  });
});
