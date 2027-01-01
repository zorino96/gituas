"use server";

import { db } from "@/lib/db";
import { ensureWorkspace } from "@/auth";
import { hashPassword, normalizeEmail, passwordProblem } from "@/lib/password";
import { clearEmailCodes, consumeEmailCode, issueEmailCode } from "@/lib/email-code-store";
import { emailEnabled } from "@/lib/mailer";
import { dict, getLang, inMcpFlowRequest, type Dict } from "@/lib/i18n";
import { keepSignupSource } from "@/lib/workspace/birth";

export type SignupResult =
  | { ok: true; email: string; verify: boolean }
  | { ok: false; error: string; field?: "name" | "email" | "password" | "code" };

const DAY_MS = 24 * 60 * 60 * 1000;

async function sendCode(email: string, pending: { name: string; passwordHash: string }, t: Dict): Promise<SignupResult> {
  const r = await issueEmailCode(email, "signup", pending, t, await getLang({ publicSite: true, mcpFlow: await inMcpFlowRequest() }));
  return r.ok ? { ok: true, email, verify: true } : r;
}

async function createAccount(email: string, name: string, passwordHash: string, verified: boolean): Promise<boolean> {
  try {
    const user = await db.user.create({
      data: { name, email, passwordHash, emailVerified: verified ? new Date() : null },
      select: { id: true },
    });
    await ensureWorkspace(user.id, name);
    await keepSignupSource(user.id);
    return true;
  } catch {
    // Two sign-ups with the same address at once: the unique email wins once.
    return false;
  }
}

/**
 * Start an email-and-password sign-up. With email sending on, this only
 * sends a code and the account is created when the code comes back; without
 * it the account is created at once. Signing in happens in the browser
 * afterwards, through the same credentials provider a returning user goes
 * through, so there is one sign-in path, not two.
 */
export async function signupAction(input: { name: string; email: string; password: string }): Promise<SignupResult> {
  const t = dict(await getLang({ publicSite: true, mcpFlow: await inMcpFlowRequest() }));
  const name = input.name.trim().slice(0, 60);
  if (!name) return { ok: false, field: "name", error: t.auth.signup.nameMissing };

  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, field: "email", error: t.auth.common.badEmail };

  const problem = passwordProblem(input.password);
  if (problem === "too-short") return { ok: false, field: "password", error: t.auth.common.passwordShort };
  if (problem === "too-long") return { ok: false, field: "password", error: t.auth.common.passwordLong };

  const taken = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (taken) return { ok: false, field: "email", error: t.auth.signup.taken };

  const passwordHash = await hashPassword(input.password);
  if (emailEnabled) {
    const sent = await sendCode(email, { name, passwordHash }, t);
    // A reload lost the code box: the code sent a moment ago still works, so the form goes on to it.
    return !sent.ok && sent.error === t.auth.code.justSent ? { ok: true, email, verify: true } : sent;
  }

  if (!(await createAccount(email, name, passwordHash, false))) return { ok: false, field: "email", error: t.auth.signup.taken };
  return { ok: true, email, verify: false };
}

/** Send a fresh code for a sign-up that is waiting on one. */
export async function resendSignupCodeAction(input: { email: string }): Promise<SignupResult> {
  const t = dict(await getLang({ publicSite: true, mcpFlow: await inMcpFlowRequest() }));
  const email = normalizeEmail(input.email);
  if (!email || !emailEnabled) return { ok: false, field: "code", error: t.auth.signup.signUpAgain };
  const pending = await db.emailCode.findFirst({
    where: { email, purpose: "signup", usedAt: null, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    orderBy: { createdAt: "desc" },
    select: { name: true, passwordHash: true },
  });
  if (!pending?.name || !pending.passwordHash) return { ok: false, field: "code", error: t.auth.signup.expired };
  return sendCode(email, { name: pending.name, passwordHash: pending.passwordHash }, t);
}

/**
 * Check the emailed code; on a match, create the account. The password and name saved are the ones of the person entering
 * the code (the form still holds them): the code row may hold what someone else typed for this address after them. A page
 * opened before this sends neither, and the row's are used.
 */
export async function verifySignupAction(input: { email: string; code: string; name?: string; password?: string }): Promise<SignupResult> {
  const t = dict(await getLang({ publicSite: true, mcpFlow: await inMcpFlowRequest() }));
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, field: "code", error: t.auth.signup.signUpAgain };
  // Checked before the code is used up.
  const problem = input.password ? passwordProblem(input.password) : null;
  if (problem) return { ok: false, field: "password", error: problem === "too-short" ? t.auth.common.passwordShort : t.auth.common.passwordLong };

  const r = await consumeEmailCode(email, "signup", input.code, t);
  if (!r.ok) return r;
  if (!r.name || !r.passwordHash) return { ok: false, field: "code", error: t.auth.common.newCode };

  const name = input.name?.trim().slice(0, 60) || r.name;
  const passwordHash = input.password ? await hashPassword(input.password) : r.passwordHash;
  if (!(await createAccount(email, name, passwordHash, true))) return { ok: false, field: "email", error: t.auth.signup.taken };
  // The pending password hash has done its job; don't keep copies of it.
  await clearEmailCodes(email, "signup");
  return { ok: true, email, verify: false };
}
