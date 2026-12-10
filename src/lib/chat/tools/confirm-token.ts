// The second step of a destructive tool over /mcp. /mcp has no confirmation card, so a tool that cannot be undone (delete a post, block a
// person, delete a template) used to take `confirm: true` on the very first call, which a prompt-injected comment could ask for. Now the first
// call only returns a short-lived confirm_token; the second call must send that token back with the SAME arguments after the user said yes.
//
// Stateless: token = "<expiryUnix>.<hex>", hex = HMAC-SHA256(key, "<tenantId>|<tool>|<canonical args>|<expiryUnix>"), the key derived from AUTH_SECRET
// with a purpose label (same idea as src/lib/mcp/links.ts). A token is bound to the workspace, the tool and the exact arguments, so it cannot be
// used for another post, another person or another workspace. The in-app chat (a real card with a button) never asks for it.
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ToolRefusal, type ToolCtx } from "../types";

export const CONFIRM_TTL_MS = 10 * 60 * 1000;

/** The argument every confirm-by-token tool takes (replaces the old boolean `confirm`). */
export const confirmTokenArg = z
  .string()
  .trim()
  .min(10)
  .max(200)
  .optional()
  .describe("Leave out the first time: the tool then does nothing and returns a confirm_token. Show the user what would happen; only after they clearly said yes, call again with the same arguments plus that confirm_token.");

const IGNORED = new Set(["confirm", "confirm_token", "request_id"]);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function argsKey(args: Record<string, unknown>): string {
  return canonical(Object.fromEntries(Object.entries(args).filter(([k, v]) => !IGNORED.has(k) && v !== undefined)));
}

function mac(tenantId: string, tool: string, args: Record<string, unknown>, expiry: number, secret: string): string {
  const key = createHmac("sha256", secret).update("gituas-mcp-confirm-key").digest();
  return createHmac("sha256", key).update(`${tenantId}|${tool}|${argsKey(args)}|${expiry}`).digest("hex");
}

function secretOrThrow(secret?: string): string {
  const s = secret ?? process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}

export function issueConfirmToken(tenantId: string, tool: string, args: Record<string, unknown>, nowMs = Date.now(), secret?: string): string {
  const expiry = Math.floor((nowMs + CONFIRM_TTL_MS) / 1000);
  return `${expiry}.${mac(tenantId, tool, args, expiry, secretOrThrow(secret))}`;
}

export function verifyConfirmToken(tenantId: string, tool: string, args: Record<string, unknown>, token: unknown, nowMs = Date.now(), secret?: string): boolean {
  if (typeof token !== "string" || token.length > 200) return false;
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  const expiry = Number(m[1]);
  if (expiry * 1000 < nowMs) return false;
  const want = Buffer.from(mac(tenantId, tool, args, expiry, secretOrThrow(secret)), "hex");
  const got = Buffer.from(m[2], "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * Over /mcp: refuses (nothing was done) with a fresh confirm_token unless the call carries a valid one for exactly these arguments.
 * In the app chat (any other thread) it does nothing: the card is the confirmation.
 */
export function requireConfirm(ctx: ToolCtx, tool: string, args: Record<string, unknown>, what: string): void {
  if (ctx.threadId !== "mcp") return;
  const given = args.confirm_token;
  if (verifyConfirmToken(ctx.tenantId, tool, args, given)) return;
  const token = issueConfirmToken(ctx.tenantId, tool, args);
  const stale = typeof given === "string" && given.length > 0 ? "The confirm_token is not valid for these arguments or has expired. " : "";
  throw new ToolRefusal(
    `${stale}Nothing was done yet: ${what} Show this to the user and ask for a clear yes. After they said yes, call this tool again with exactly the same arguments plus confirm_token "${token}" (valid for 10 minutes, for these arguments only).`,
  );
}
