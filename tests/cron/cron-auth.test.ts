import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cronAuthorized } from "@/lib/cron-auth";

function req(authorization?: string): Request {
  const headers: Record<string, string> = {};
  if (authorization !== undefined) headers.authorization = authorization;
  return new Request("https://example.test/api/cron/x", { headers });
}

describe("cronAuthorized", () => {
  beforeEach(() => vi.stubEnv("CRON_SECRET", "s3cret-value"));
  afterEach(() => vi.unstubAllEnvs());

  it("accepts the exact Bearer secret", () => {
    expect(cronAuthorized(req("Bearer s3cret-value"))).toBe(true);
  });

  it("rejects a missing header", () => {
    expect(cronAuthorized(req())).toBe(false);
  });

  it("rejects a wrong secret of the same length", () => {
    expect(cronAuthorized(req("Bearer s3cret-valux"))).toBe(false);
  });

  it("rejects a wrong secret of a different length", () => {
    expect(cronAuthorized(req("Bearer s3cret"))).toBe(false);
    expect(cronAuthorized(req("Bearer s3cret-value-extra"))).toBe(false);
  });

  it("rejects the bare secret without the Bearer prefix", () => {
    expect(cronAuthorized(req("s3cret-value"))).toBe(false);
  });

  it("fails closed when CRON_SECRET is unset", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(cronAuthorized(req("Bearer "))).toBe(false);
    expect(cronAuthorized(req("Bearer undefined"))).toBe(false);
    expect(cronAuthorized(req(""))).toBe(false);
  });
});
