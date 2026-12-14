import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ store: { findFirst: vi.fn(), update: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER", region: null })) }));
vi.mock("@/lib/i18n", async () => ({ dict: () => en, getLang: async () => "en" }));

import { saveStoreSettingsAction } from "@/app/app/automation/actions";
import { en } from "@/lib/i18n/en";

const saved = () => db.store.update.mock.calls.at(-1)?.[0].data;

beforeEach(() => {
  vi.clearAllMocks();
  db.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1" });
});

describe("saveStoreSettingsAction: the comment switch", () => {
  it("is cleared when the replies are switched on for both, kept when they go off, and saved alone", async () => {
    expect(await saveStoreSettingsAction("s1", { automationEnabled: true })).toMatchObject({ ok: true });
    expect(saved()).toEqual({ automationEnabled: true, commentRepliesOff: false });
    await saveStoreSettingsAction("s1", { automationEnabled: false });
    expect(saved()).toEqual({ automationEnabled: false });
    await saveStoreSettingsAction("s1", { commentRepliesOff: true });
    expect(saved()).toEqual({ commentRepliesOff: true });
    await saveStoreSettingsAction("s1", { automationEnabled: true, commentRepliesOff: true });
    expect(saved()).toEqual({ automationEnabled: true, commentRepliesOff: true });
  });
});
