import NextAuth from "next-auth";
import type { JWT } from "next-auth/jwt";
import type { Provider } from "next-auth/providers";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { createHash } from "node:crypto";

import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { attributeNewWorkspace } from "@/lib/partners/attribute";
import { normalizeEmail, verifyPassword } from "@/lib/password";
import { keepSignupSource, regionOfRequest } from "@/lib/workspace/birth";

/** Guessing throttle: this many failed passwords per address AND connection per window. */
export const MAX_FAILURES = 10;
/**
 * Ceiling for one address across all connections. Higher than MAX_FAILURES so a stranger who knows an owner's email cannot
 * lock the owner out with a few wrong guesses, yet a spread-out guessing attack still stops.
 */
export const MAX_FAILURES_PER_EMAIL = 50;
/** LoginAttempt has no address column: a failure also writes a row keyed "email|hash of the connection" (never the raw address). */
export const attemptKey = (email: string, ip: string): string => `${email}|${createHash("sha256").update(ip).digest("hex").slice(0, 16)}`;
export const WINDOW_MS = 15 * 60 * 1000;

/**
 * Session versions, cached briefly so every auth() call isn't a database
 * read. A stale entry is always older than the truth, and only a token older
 * than the cached version is refused — so the cache can delay signing out
 * other devices by up to VERSION_TTL_MS, but never signs out a fresh token.
 */
const versionCache = new Map<string, { v: number; at: number }>();
const VERSION_TTL_MS = 30_000;

async function sessionVersion(userId: string, fresh = false): Promise<number | null> {
  const hit = versionCache.get(userId);
  if (!fresh && hit && Date.now() - hit.at < VERSION_TTL_MS) return hit.v;
  const row = await db.user.findUnique({ where: { id: userId }, select: { sessionVersion: true } });
  if (!row) {
    versionCache.delete(userId);
    return null;
  }
  versionCache.set(userId, { v: row.sessionVersion, at: Date.now() });
  return row.sessionVersion;
}

/**
 * The jwt callback. At sign-in the token records the account's session
 * version; afterwards a token from before the latest password change, or for
 * an account that no longer exists, is refused (null signs the device out).
 * Tokens issued before versions existed carry none and count as version 0.
 */
export async function checkSessionToken({ token, user }: { token: JWT; user?: { id?: string } | null }): Promise<JWT | null> {
  if (user?.id) {
    token.sub = user.id;
    token.sv = (await sessionVersion(user.id, true)) ?? 0;
    return token;
  }
  if (token.sub) {
    const current = await sessionVersion(token.sub);
    if (current === null || Number(token.sv ?? 0) < current) return null;
  }
  return token;
}

/** Google sign-in switches on when its credentials exist in the environment. */
export const googleEnabled = !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

const providers: Provider[] = [
  GitHub({
    clientId: process.env.AUTH_GITHUB_ID!,
    clientSecret: process.env.AUTH_GITHUB_SECRET!,
    // GitHub OAuth Apps don't support PKCE — only standard "state" check.
    checks: ["state"],
    authorization: {
      params: {
        // Sign-in only needs the profile and the verified address. No repo access, and no GitHub token is ever used.
        scope: "read:user user:email",
      },
    },
  }),
  Credentials({
    id: "credentials",
    name: "Email",
    credentials: { email: {}, password: {} },
    async authorize(raw, request) {
      const email = normalizeEmail(String(raw?.email ?? ""));
      const password = String(raw?.password ?? "");
      if (!email || !password) return null;

      const since = new Date(Date.now() - WINDOW_MS);
      const key = attemptKey(email, request ? clientIp(request.headers) : "unknown");
      const [failures, perConnection] = await Promise.all([
        db.loginAttempt.count({ where: { email, createdAt: { gte: since } } }),
        db.loginAttempt.count({ where: { email: key, createdAt: { gte: since } } }),
      ]);
      if (failures >= MAX_FAILURES_PER_EMAIL || perConnection >= MAX_FAILURES) return null;

      const user = await db.user.findUnique({ where: { email } });
      const ok = !!user?.passwordHash && (await verifyPassword(password, user.passwordHash));
      if (!ok || !user) {
        await db.loginAttempt.createMany({ data: [{ email }, { email: key }] });
        return null;
      }
      await db.loginAttempt.deleteMany({ where: { email: { in: [email, key] } } });
      return { id: user.id, name: user.name, email: user.email, image: user.image };
    },
  }),
];

if (googleEnabled) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID!,
      clientSecret: process.env.AUTH_GOOGLE_SECRET!,
    }),
  );
}

/**
 * A wrong email or password is normal traffic, so it gets one short line and
 * no stack trace. Every other error keeps Auth.js's full logging.
 */
export function isCredentialsSignin(error: unknown): boolean {
  const e = error as { type?: unknown; name?: unknown; cause?: { err?: unknown } } | null;
  const inner = e?.cause?.err as { type?: unknown; name?: unknown } | undefined;
  return (
    e?.type === "CredentialsSignin" ||
    e?.name === "CredentialsSignin" ||
    inner?.type === "CredentialsSignin" ||
    inner?.name === "CredentialsSignin"
  );
}

export const authLogger = {
  error(error: Error) {
    if (isCredentialsSignin(error)) {
      console.error("[auth] sign-in failed: CredentialsSignin");
      return;
    }
    console.error(error);
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(db),
  logger: authLogger,
  providers,
  // JWT sessions: Auth.js only supports email-and-password sign-in with JWT
  // sessions. Accounts and users still live in the database through the adapter.
  session: { strategy: "jwt" },
  // Failed sign-ins (an expired check cookie, a provider error) come back to
  // the sign-in page with ?error= instead of Auth.js's bare English error page.
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    jwt: checkSessionToken,
    async session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub;
      return session;
    },
  },
  events: {
    // A workspace for every new user, created once the adapter has written the
    // user row — at signIn time a first-time OAuth user does not have their
    // database id yet. currentWorkspace() also creates one lazily as a backstop.
    async createUser({ user }) {
      if (!user.id) return;
      await ensureWorkspace(user.id, user.name);
      await keepSignupSource(user.id);
    },
    // Google has already verified the address, but Auth.js stores OAuth users
    // with emailVerified null — which would keep them from accepting invites.
    async signIn({ user, account, profile }) {
      // No code uses a GitHub token, so none is kept: a database leak must not hand out access to anyone's repositories.
      if (account?.provider === "github") await dropGithubTokens(account.providerAccountId);
      if (account?.provider === "google" && profile?.email_verified && user.id) {
        await db.user.updateMany({ where: { id: user.id, emailVerified: null }, data: { emailVerified: new Date() } });
      }
    },
  },
});

async function dropGithubTokens(providerAccountId: string): Promise<void> {
  try {
    await db.account.updateMany({
      where: { provider: "github", providerAccountId },
      data: { access_token: null, refresh_token: null, id_token: null },
    });
  } catch {
    // Never block a sign-in over housekeeping.
  }
}

/** The user's workspace, created on first need. Safe to call concurrently. */
export async function ensureWorkspace(userId: string, name?: string | null) {
  const existing = await db.tenant.findFirst({ where: { ownerId: userId }, select: { id: true } });
  if (existing) {
    // Workspaces are found through memberships, so an owner must always have one.
    await db.membership.upsert({
      where: { tenantId_userId: { tenantId: existing.id, userId } },
      create: { tenantId: existing.id, userId, role: "OWNER" },
      update: {},
    });
    return existing;
  }
  let created: { id: string };
  try {
    const region = await regionOfRequest();
    created = await db.tenant.create({
      data: {
        name: name?.trim() || (region === "outside" ? "My accounts" : "هەژمارەکانم"),
        slug: `t-${userId.slice(0, 8)}${userId.slice(-4)}`,
        ownerId: userId,
        region,
        memberships: { create: { userId, role: "OWNER" } },
      },
      select: { id: true },
    });
  } catch {
    // A concurrent request created it first (unique slug) — use that one.
    const again = await db.tenant.findFirst({ where: { ownerId: userId }, select: { id: true } });
    if (again) return again;
    throw new Error("Could not create a workspace");
  }
  // A partner's link that brought this person (flag off or no cookie: nothing happens). Never stops a sign-up.
  try {
    await attributeNewWorkspace(created.id, userId);
  } catch {
    // ignored
  }
  return created;
}
