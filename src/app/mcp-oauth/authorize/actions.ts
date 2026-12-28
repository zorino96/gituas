"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { rememberWorkspace } from "@/app/app/data";
import { db } from "@/lib/db";
import { authorizeCallbackUrl, authorizeLoginUrl, connectStartHref, consentWorkspaces, issueConsentCode, parseAuthorize, rememberedWorkspaceId, returnUrl } from "@/lib/mcp/consent";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { consentRequestHash, consumePending, PENDING_COOKIE, PENDING_COOKIE_PATH, PENDING_TTL_SEC, signPending } from "@/lib/mcp/pending-consent";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { canUseAssistant } from "@/lib/workspace/roles";

/**
 * The person answered on the Allow page, so an earlier "continue and allow" click is spent. Without this a Deny (or an Allow)
 * followed by a connect or a reload could still be finished by that older click.
 */
async function dropPendingClick() {
  try {
    const jar = await cookies();
    if (jar.get(PENDING_COOKIE)) jar.delete({ name: PENDING_COOKIE, path: PENDING_COOKIE_PATH });
  } catch {
    /* no request cookies here: there is no click to drop */
  }
}

/** Allow or Deny. Everything is checked again from the posted fields; the result is the address to send the person to. */
export async function decideAction(
  fields: Record<string, string>,
  tenantId: string,
  allow: boolean,
): Promise<{ ok: true; url: string } | { ok: false }> {
  const safe: Record<string, string> = {};
  for (const k of ["client_id", "redirect_uri", "code_challenge", "scope", "state"]) safe[k] = typeof fields?.[k] === "string" ? fields[k] : "";
  const req = await parseAuthorize({ ...safe, response_type: "code", code_challenge_method: "S256" });
  if (!req) return { ok: false };
  await dropPendingClick();
  if (!allow) return { ok: true, url: returnUrl(req.redirectUri, { error: "access_denied", state: req.state }) };
  const userId = (await auth())?.user?.id;
  const tid = typeof tenantId === "string" ? tenantId : "";
  if (!userId) return { ok: false };
  return issueConsentCode(req, userId, tid);
}

const REQUEST_KEYS = ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource"];

/** The authorize request again from the posted fields (only its own keys, as strings), checked like a fresh one. Null when it is not valid. */
async function checkedRequest(fields: Record<string, string>) {
  const safe: Record<string, string> = {};
  for (const k of REQUEST_KEYS) safe[k] = typeof fields?.[k] === "string" ? fields[k] : "";
  const raw = { ...safe, response_type: "code", code_challenge_method: "S256" };
  const req = await parseAuthorize(raw);
  return req ? { raw, req } : null;
}

async function requestFrom(fields: Record<string, string>) {
  return (await checkedRequest(fields))?.raw ?? null;
}

/** The workspace must be a shop this person may configure and that MCP is allowed on. */
async function ownWorkspace(userId: string, tenantId: unknown): Promise<string | null> {
  const tid = typeof tenantId === "string" ? tenantId : "";
  if (!tid || !mcpTenantAllowed(tid)) return null;
  const m = await db.membership.findFirst({ where: { userId, tenantId: tid }, select: { role: true, tenant: { select: { kind: true } } } });
  return m && m.tenant.kind === "MERCHANT" && canUseAssistant(m.role) ? tid : null;
}

/** The workspace the person picked on the consent page becomes the one the platform connects (and the WhatsApp pop-up) act on. */
export async function chooseWorkspaceAction(tenantId: string): Promise<{ ok: boolean }> {
  const userId = (await auth())?.user?.id;
  if (!userId || !mcpEnabled()) return { ok: false };
  const tid = await ownWorkspace(userId, tenantId);
  if (!tid) return { ok: false };
  await rememberWorkspace(tid);
  return { ok: true };
}

/**
 * Starts the normal platform connect for the picked workspace, returning to this very authorize request (nothing about it
 * changes: client, redirect address, state and PKCE challenge are rebuilt from the same checked fields). Returns only on failure.
 */
export async function startConnectAction(
  fields: Record<string, string>,
  tenantId: string,
  platform: string,
  ack: boolean,
): Promise<{ ok: false; soon?: true }> {
  if (platform === "tiktok" && (await tiktokConnectSoon(tenantId).catch(() => true))) return { ok: false, soon: true };
  const raw = await requestFrom(fields);
  const userId = (await auth())?.user?.id;
  if (!raw || !userId || !mcpEnabled()) return { ok: false };
  const tid = await ownWorkspace(userId, tenantId);
  const href = tid ? connectStartHref(platform, raw, ack === true) : null;
  if (!tid || !href) return { ok: false };
  await rememberWorkspace(tid);
  redirect(href);
}

/**
 * "Continue ... and allow <app>": the person's own click on the sign-in step. The request is checked again from the posted
 * fields (client, exact redirect address, PKCE S256, scope, resource), then a signed single-use cookie that names exactly this
 * request is set for ten minutes. Where to go next is returned for the page to follow: Google sign-in comes back to this very
 * authorize request; email goes to the shop sign-in with it as ?next. Server actions only accept same-origin posts.
 */
export async function beginConsentAction(
  fields: Record<string, string>,
  method: "google" | "email",
): Promise<{ ok: true; next: string } | { ok: false }> {
  if (!mcpEnabled()) return { ok: false };
  const c = await checkedRequest(fields);
  if (!c) return { ok: false };
  const callback = authorizeCallbackUrl(c.raw);
  if (!callback) return { ok: false };
  try {
    (await cookies()).set(PENDING_COOKIE, signPending(consentRequestHash(c.raw)), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: PENDING_COOKIE_PATH,
      maxAge: PENDING_TTL_SEC,
    });
  } catch {
    // No cookie (no server secret): the person still signs in and lands on the normal Allow page.
  }
  return { ok: true, next: method === "google" ? callback : authorizeLoginUrl(c.raw) };
}

/**
 * The second half of one click, run when the signed-in person lands on the authorize page with the cookie of exactly this
 * request. Allowed only with exactly one eligible workspace (several: nothing is used up and the page shows its picker).
 * The cookie is used up, then the code is issued by the same function the Allow button uses.
 */
export async function autoConsentAction(fields: Record<string, string>): Promise<{ ok: true; url: string } | { ok: false }> {
  const c = await checkedRequest(fields);
  const userId = (await auth())?.user?.id;
  if (!c || !userId || !mcpEnabled()) return { ok: false };
  const workspaces = await consentWorkspaces(userId);
  if (workspaces.length !== 1) return { ok: false };
  const jar = await cookies();
  if (!consumePending(jar.get(PENDING_COOKIE)?.value, consentRequestHash(c.raw))) return { ok: false };
  jar.delete({ name: PENDING_COOKIE, path: PENDING_COOKIE_PATH });
  await rememberWorkspace(workspaces[0].id);
  return issueConsentCode(c.req, userId, workspaces[0].id);
}

/**
 * Remembered consent: this signed-in person already allowed this exact app (same client_id, same scopes) in one of their
 * workspaces and has not revoked it, so the page does not ask again. The request is checked like a fresh one (client, exact
 * registered redirect address, PKCE S256, scope, resource) and the code is issued by the same function the Allow button uses.
 * Any doubt (no match, revoked, other scopes, an unregistered address) gives ok:false and the normal Allow page is shown.
 */
export async function rememberedConsentAction(fields: Record<string, string>): Promise<{ ok: true; url: string } | { ok: false }> {
  const c = await checkedRequest(fields);
  const userId = (await auth())?.user?.id;
  if (!c || !userId || !mcpEnabled()) return { ok: false };
  const workspaces = await consentWorkspaces(userId);
  const tenantId = await rememberedWorkspaceId(c.req, userId, workspaces);
  if (!tenantId) return { ok: false };
  const jar = await cookies();
  if (jar.get(PENDING_COOKIE)) jar.delete({ name: PENDING_COOKIE, path: PENDING_COOKIE_PATH });
  await rememberWorkspace(tenantId);
  return issueConsentCode(c.req, userId, tenantId);
}
