import { describe, expect, it } from "vitest";
import { CONFIRM_TTL_MS, issueConfirmToken, requireConfirm, verifyConfirmToken } from "@/lib/chat/tools/confirm-token";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";

const SECRET = "test-secret-for-confirm-tokens";
const ctx = (o: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "mcp", attachments: [], review: false, deadline: Date.now() + 30_000, ...o });
const tokenIn = (e: unknown) => /confirm_token "([^"]+)"/.exec((e as Error).message)?.[1] ?? "";
process.env.AUTH_SECRET = SECRET;

describe("confirm tokens", () => {
  it("a token is bound to the workspace, the tool and the exact arguments", () => {
    const now = 1_800_000_000_000;
    const t = issueConfirmToken("t1", "delete_facebook_post", { post: "1_2" }, now, SECRET);
    expect(verifyConfirmToken("t1", "delete_facebook_post", { post: "1_2" }, t, now + 1000, SECRET)).toBe(true);
    // request_id and the confirm fields do not count as arguments; key order does not matter
    expect(verifyConfirmToken("t1", "delete_facebook_post", { request_id: "r", confirm_token: t, post: "1_2" }, t, now + 1000, SECRET)).toBe(true);
    expect(verifyConfirmToken("t2", "delete_facebook_post", { post: "1_2" }, t, now + 1000, SECRET)).toBe(false);
    expect(verifyConfirmToken("t1", "block_page_user", { post: "1_2" }, t, now + 1000, SECRET)).toBe(false);
    expect(verifyConfirmToken("t1", "delete_facebook_post", { post: "1_3" }, t, now + 1000, SECRET)).toBe(false);
    expect(verifyConfirmToken("t1", "delete_facebook_post", { post: "1_2" }, t, now + 1000, "another-secret")).toBe(false);
  });

  it("expires after ten minutes and rejects junk", () => {
    const now = 1_800_000_000_000;
    const t = issueConfirmToken("t1", "x", { a: 1 }, now, SECRET);
    expect(verifyConfirmToken("t1", "x", { a: 1 }, t, now + CONFIRM_TTL_MS - 5000, SECRET)).toBe(true);
    expect(verifyConfirmToken("t1", "x", { a: 1 }, t, now + CONFIRM_TTL_MS + 5000, SECRET)).toBe(false);
    for (const junk of [undefined, "", "abc", true, 5, "1.2", `${"9".repeat(12)}.${"0".repeat(64)}`]) expect(verifyConfirmToken("t1", "x", { a: 1 }, junk, now, SECRET)).toBe(false);
  });

  it("requireConfirm: the first /mcp call refuses with a token, the second with that token passes, the chat needs none", () => {
    let first: unknown;
    try {
      requireConfirm(ctx(), "delete_facebook_post", { post: "1_2" }, "the post would be deleted.");
    } catch (e) {
      first = e;
    }
    expect(first).toBeInstanceOf(ToolRefusal);
    const token = tokenIn(first);
    expect(token).not.toBe("");
    expect(() => requireConfirm(ctx(), "delete_facebook_post", { post: "1_2", confirm_token: token }, "x")).not.toThrow();
    expect(() => requireConfirm(ctx(), "delete_facebook_post", { post: "1_2", confirm: true } as never, "x")).toThrow(ToolRefusal);
    expect(() => requireConfirm(ctx(), "delete_facebook_post", { post: "OTHER", confirm_token: token }, "x")).toThrow(/not valid/);
    expect(() => requireConfirm(ctx({ threadId: "thread1" }), "delete_facebook_post", { post: "1_2" }, "x")).not.toThrow();
  });
});
