import { describe, expect, it } from "vitest";
import { pickWorkspace } from "@/lib/workspace/pick";
import { showSwitcher, switcherChoices } from "@/lib/workspace/switcher";

const w = (id: string, kindChosen: boolean, role: "OWNER" | "ADMIN" | "MEMBER" = "OWNER") => ({ id, name: id, role, kindChosen });

describe("the workspace switcher", () => {
  it("hides the empty placeholder an invited person got at sign-up", () => {
    const list = [w("blank", false), w("shop", true, "MEMBER")];
    expect(switcherChoices(list, "shop")).toEqual([{ id: "shop", name: "shop", role: "MEMBER" }]);
    expect(showSwitcher(switcherChoices(list, "shop"))).toBe(false);
  });
  it("shows it when there are two real workspaces, with the role of each", () => {
    const c = switcherChoices([w("a", true), w("b", true, "ADMIN")], "a");
    expect(showSwitcher(c)).toBe(true);
    expect(c.map((x) => x.role)).toEqual(["OWNER", "ADMIN"]);
  });
  it("keeps the current workspace even when it is a placeholder, and never returns nothing", () => {
    expect(switcherChoices([w("blank", false), w("shop", true)], "blank").map((x) => x.id)).toEqual(["blank", "shop"]);
    expect(switcherChoices([w("blank", false)], "blank")).toHaveLength(1);
  });
  it("opens the workspace named by the cookie only while the person is still a member of it", () => {
    const rows = [
      { id: "a", kindChosen: true, joinedAt: new Date("2026-01-01") },
      { id: "b", kindChosen: true, joinedAt: new Date("2026-02-01") },
    ];
    expect(pickWorkspace(rows, "b")?.id).toBe("b");
    expect(pickWorkspace([rows[0]], "b")?.id).toBe("a");
  });
});
