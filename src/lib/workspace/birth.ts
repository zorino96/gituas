// What is noted once, when an account or a workspace is made: the rough place it was opened from and where the person came from.
// Both read the current request. Neither may ever stop a sign-up.

import { cookies, headers } from "next/headers";

import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { ipPlace, type IpPlace } from "@/lib/i18n/ip-place";
import { parseSource, SOURCE_COOKIE } from "@/lib/signup-source";

/** Iraq, outside or unknown, from the visitor's address; the address itself goes nowhere. */
export async function regionOfRequest(): Promise<IpPlace> {
  try {
    return ipPlace(clientIp(await headers()));
  } catch {
    return "unknown";
  }
}

/** Copy the sign-up cookie to the new user and delete it. Call from a server action or route handler (only those can delete a cookie). */
export async function keepSignupSource(userId: string): Promise<void> {
  try {
    const jar = await cookies();
    const raw = jar.get(SOURCE_COOKIE)?.value;
    if (!raw) return;
    const source = parseSource(raw);
    if (source) await db.user.update({ where: { id: userId }, data: { signupSource: { ...source } }, select: { id: true } });
    jar.delete(SOURCE_COOKIE);
  } catch (e) {
    console.error("[signup] the sign-up source was not kept:", e instanceof Error ? e.name : "unknown error");
  }
}
