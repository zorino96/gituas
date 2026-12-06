import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: {}, signIn: {}, signOut: {} }),
}));
vi.mock("next-auth/providers/github", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/google", () => ({ default: () => ({}) }));
vi.mock("next-auth/providers/credentials", () => ({ default: () => ({}) }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/password", () => ({ normalizeEmail: (s: string) => s, verifyPassword: async () => false }));

import { authLogger, isCredentialsSignin } from "@/auth";

class CredentialsSignin extends Error {
  type = "CredentialsSignin";
  constructor() {
    super("CredentialsSignin");
    this.name = "CredentialsSignin";
  }
}

describe("auth logger", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prints one short line for a wrong-password sign-in, without a stack", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error(new CredentialsSignin());
    expect(err).toHaveBeenCalledTimes(1);
    const line = String(err.mock.calls[0][0]);
    expect(line).toBe("[auth] sign-in failed: CredentialsSignin");
    expect(line).not.toContain("\n");
  });

  it("recognises a CredentialsSignin wrapped in a cause", () => {
    expect(isCredentialsSignin({ cause: { err: { type: "CredentialsSignin" } } })).toBe(true);
    expect(isCredentialsSignin(new Error("boom"))).toBe(false);
  });

  it("delegates other errors to console.error unchanged", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("boom");
    authLogger.error(boom);
    expect(err).toHaveBeenCalledWith(boom);
  });
});
