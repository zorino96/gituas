import { db } from "@/lib/db";
import { partnersEnabled } from "@/lib/partners/flag";

/** True only when the env value is set and equals the e-mail (trimmed, lowercased). Unset or empty means nobody. */
export function isPlatformOwnerEmail(email: string | null | undefined, env: string | undefined = process.env.PLATFORM_OWNER_EMAIL): boolean {
  const owner = (env ?? "").trim().toLowerCase();
  const mail = (email ?? "").trim().toLowerCase();
  return owner.length > 0 && mail.length > 0 && owner === mail;
}

/**
 * Whether this signed-in user is the platform owner: the flag is on, PLATFORM_OWNER_EMAIL is set, the user's e-mail equals it and
 * is verified. Never throws; any problem is "no".
 */
export async function isPlatformOwnerUser(userId: string | null | undefined): Promise<boolean> {
  try {
    if (!partnersEnabled() || !userId || !(process.env.PLATFORM_OWNER_EMAIL ?? "").trim()) return false;
    const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } });
    return !!user?.emailVerified && isPlatformOwnerEmail(user.email);
  } catch {
    return false;
  }
}
