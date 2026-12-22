import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ws: null as null | { id: string; role: string }, reset: vi.fn(), revalidate: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidate }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
vi.mock("@/lib/shop/playbook/store", () => ({ resetPlaybook: h.reset }));
vi.mock("@/lib/i18n", () => ({
  getLang: async () => "en",
  dict: () => ({ actions: { common: { signIn: "sign-in" }, automation: { storeNotFound: "not-found" } }, common: { notAllowed: "not-allowed" } }),
}));

import { resetPlaybookAction } from "@/app/app/automation/playbook-actions";

beforeEach(() => {
  vi.stubEnv("PLAYBOOK_ENABLED", "1");
  h.ws = { id: "t1", role: "OWNER" };
  h.reset.mockReset().mockResolvedValue(true);
  h.revalidate.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("resetPlaybookAction", () => {
  it("resets the shop for the signed-in workspace", async () => {
    expect(await resetPlaybookAction("s1")).toEqual({ ok: true });
    expect(h.reset).toHaveBeenCalledWith("t1", "s1");
    expect(h.revalidate).toHaveBeenCalledWith("/app/automation");
  });

  it("refuses without a session", async () => {
    h.ws = null;
    expect(await resetPlaybookAction("s1")).toEqual({ ok: false, error: "sign-in" });
    expect(h.reset).not.toHaveBeenCalled();
  });

  it("refuses a role that may not configure", async () => {
    h.ws = { id: "t1", role: "VIEWER" };
    expect(await resetPlaybookAction("s1")).toEqual({ ok: false, error: "not-allowed" });
    expect(h.reset).not.toHaveBeenCalled();
  });

  it("does nothing while the flag is off", async () => {
    vi.stubEnv("PLAYBOOK_ENABLED", "0");
    expect(await resetPlaybookAction("s1")).toEqual({ ok: false, error: "not-allowed" });
    expect(h.reset).not.toHaveBeenCalled();
  });

  it("reports a shop that is not the workspace's own", async () => {
    h.reset.mockResolvedValue(false);
    expect(await resetPlaybookAction("other")).toEqual({ ok: false, error: "not-found" });
    expect(h.revalidate).not.toHaveBeenCalled();
  });
});
