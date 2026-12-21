import { describe, expect, it } from "vitest";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { toolsFor } from "@/lib/chat/registry";
import { roleMayUse, STAFF_DENIED_TOOLS } from "@/lib/workspace/tool-access";

const names = (role: "OWNER" | "ADMIN" | "MEMBER") => new Set(toolsFor(ALL_TOOLS, "shop", role, { telegram: true }).map((t) => t.name));

describe("which chat tools each role gets", () => {
  it("only names real tools in the staff deny list (so it cannot drift)", () => {
    const real = new Set(ALL_TOOLS.map((t) => t.name));
    for (const n of STAFF_DENIED_TOOLS) expect(real.has(n), n).toBe(true);
  });
  it("catches a new destructive tool that nobody put in the deny list", () => {
    const risky = ALL_TOOLS.filter((t) => /^(delete|hide|block|edit(?!_picture|_video)|cancel|remove)_/.test(t.name) && (t.permission === "publish" || t.permission === "engage"));
    for (const t of risky) expect(STAFF_DENIED_TOOLS, `${t.name} reaches staff`).toContain(t.name);
  });
  it("gives staff the tools to read, post, schedule, reply, message and make media", () => {
    const staff = names("MEMBER");
    for (const n of ["post_now", "schedule_post", "reply_to_comment", "private_reply", "send_message", "list_comments", "make_picture", "make_video"]) expect(staff.has(n), n).toBe(true);
  });
  it("keeps every settings, account, plan and team tool away from staff", () => {
    const staff = names("MEMBER");
    for (const t of ALL_TOOLS) {
      if (t.permission === "configure" || t.permission === "team") expect(staff.has(t.name), t.name).toBe(false);
    }
    for (const n of STAFF_DENIED_TOOLS) expect(staff.has(n), n).toBe(false);
  });
  it("keeps staff inside what the owner has, and the owner keeps the destructive tools", () => {
    const staff = names("MEMBER");
    const owner = names("OWNER");
    for (const n of staff) expect(owner.has(n), n).toBe(true);
    for (const n of STAFF_DENIED_TOOLS) expect(owner.has(n), n).toBe(true);
    expect(names("ADMIN").has("hide_comment")).toBe(true);
    expect(owner.size).toBeGreaterThan(staff.size);
  });
  it("answers per tool for the run-time re-check", () => {
    expect(roleMayUse("MEMBER", { name: "hide_comment", permission: "engage" })).toBe(false);
    expect(roleMayUse("ADMIN", { name: "hide_comment", permission: "engage" })).toBe(true);
    expect(roleMayUse("MEMBER", { name: "reply_to_comment", permission: "engage" })).toBe(true);
    expect(roleMayUse("MEMBER", { name: "set_settings", permission: "configure" })).toBe(false);
  });
});
