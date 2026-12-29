// Who runs Gituas: the verified user whose e-mail is PLATFORM_OWNER_EMAIL, and the oldest workspace that person owns. Internal notices go
// there and nowhere else: when it is not set or not found the answer is null and nobody gets anything. Never "the oldest workspace",
// which on the live site is a customer's.
import { db } from "@/lib/db";

export interface PlatformOwner {
  userId: string;
  tenantId: string;
  email: string;
}

const KEEP_MS = 5 * 60_000;
let kept: { at: number; email: string; owner: PlatformOwner | null } | null = null;

export async function platformOwner(now: number = Date.now()): Promise<PlatformOwner | null> {
  const email = (process.env.PLATFORM_OWNER_EMAIL ?? "").trim().toLowerCase();
  if (!email) return null;
  if (kept && kept.email === email && now >= kept.at && now - kept.at < KEEP_MS) return kept.owner;
  try {
    const users = await db.user.findMany({ where: { email: { equals: email, mode: "insensitive" }, emailVerified: { not: null } }, take: 5, select: { id: true, email: true } });
    // Compared again here: "insensitive" matching in the database may read "_" as any letter.
    const user = users.find((u) => u.email?.trim().toLowerCase() === email);
    const own = user
      ? await db.membership.findFirst({ where: { userId: user.id, role: "OWNER" }, orderBy: { tenant: { createdAt: "asc" } }, select: { tenantId: true } })
      : null;
    const owner = user && own ? { userId: user.id, tenantId: own.tenantId, email } : null;
    kept = { at: now, email, owner };
    return owner;
  } catch {
    return null;
  }
}

/** Tests only. */
export function resetPlatformOwner(): void {
  kept = null;
}
