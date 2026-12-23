import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit A1: the account gets the password of the person who enters the code, not the one in the code row (someone else may
// have typed the address after them, and only the newest row counts).

const db = vi.hoisted(() => ({ user: { create: vi.fn(), findUnique: vi.fn() }, emailCode: { findFirst: vi.fn() } }));
const store = vi.hoisted(() => ({ consumeEmailCode: vi.fn(), clearEmailCodes: vi.fn(), issueEmailCode: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/auth", () => ({ ensureWorkspace: vi.fn() }));
vi.mock("@/lib/email-code-store", () => store);
vi.mock("@/lib/mailer", () => ({ emailEnabled: true }));
vi.mock("@/lib/workspace/birth", () => ({ keepSignupSource: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en", inMcpFlowRequest: async () => false };
});

import { verifySignupAction } from "@/app/signup/actions";
import { hashPassword, verifyPassword } from "@/lib/password";

const saved = () => db.user.create.mock.calls[0][0].data as { name: string; passwordHash: string };

describe("verifySignupAction", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    db.user.create.mockResolvedValue({ id: "u1" });
    store.consumeEmailCode.mockResolvedValue({ ok: true, name: "Someone else", passwordHash: await hashPassword("their-password-2") });
  });

  it("saves the password and name of the person entering the code", async () => {
    expect(await verifySignupAction({ email: "v@x.com", code: "123456", name: "Vera", password: "my-password-1" })).toMatchObject({ ok: true });
    expect(await verifyPassword("my-password-1", saved().passwordHash)).toBe(true);
    expect(await verifyPassword("their-password-2", saved().passwordHash)).toBe(false);
    expect(saved().name).toBe("Vera");
  });

  it("does not use up the code for a password that is refused", async () => {
    expect(await verifySignupAction({ email: "v@x.com", code: "123456", password: "short" })).toMatchObject({ ok: false, field: "password" });
    expect(store.consumeEmailCode).not.toHaveBeenCalled();
  });

  it("still finishes for a page opened before this, which sends only the code", async () => {
    expect(await verifySignupAction({ email: "v@x.com", code: "123456" })).toMatchObject({ ok: true });
    expect(await verifyPassword("their-password-2", saved().passwordHash)).toBe(true);
  });
});
