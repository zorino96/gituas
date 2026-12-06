import { timingSafeEqual } from "node:crypto";

// Cron routes accept only `Authorization: Bearer <CRON_SECRET>`.
// Fails closed when CRON_SECRET is unset or empty. The comparison is constant-time
// (the length check is the only early exit, and it reveals nothing about the secret's content).
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const got = Buffer.from(req.headers.get("authorization") ?? "", "utf8");
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}
