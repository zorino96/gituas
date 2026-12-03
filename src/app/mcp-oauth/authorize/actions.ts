"use server";

import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { rememberWorkspace } from "@/app/app/data";
import { db } from "@/lib/db";
import { connectStartHref, parseAuthorize, returnUrl } from "@/lib/mcp/consent";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { issueCode, OAuthError } from "@/lib/mcp/oauth";
import { can } from "@/lib/newsroom/roles";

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
  if (!allow) return { ok: true, url: returnUrl(req.redirectUri, { error: "access_denied", state: req.state }) };
  const userId = (await auth())?.user?.id;
  const tid = typeof tenantId === "string" ? tenantId : "";
  if (!userId || !mcpEnabled() || !tid || !mcpTenantAllowed(tid)) return { ok: false };
  try {
    const code = await issueCode({
      clientId: req.clientId, redirectUri: req.redirectUri, challenge: req.challenge, scope: req.scope, userId, tenantId: tid,
    });
    return { ok: true, url: returnUrl(req.redirectUri, { code, state: req.state }) };
  } catch (e) {
    if (e instanceof OAuthError) return { ok: false };
    throw e;
  }
}

const REQUEST_KEYS = ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource"];

/** The authorize request again from the posted fields (only its own keys, as strings), checked like a fresh one. Null when it is not valid. */
async function requestFrom(fields: Record<string, string>) {
  const safe: Record<string, string> = {};
  for (const k of REQUEST_KEYS) safe[k] = typeof fields?.[k] === "string" ? fields[k] : "";
  const raw = { ...safe, response_type: "code", code_challenge_method: "S256" };
  return (await parseAuthorize(raw)) ? raw : null;
}

/** The workspace must be a shop this person may configure and that MCP is allowed on. */
async function ownWorkspace(userId: string, tenantId: unknown): Promise<string | null> {
  const tid = typeof tenantId === "string" ? tenantId : "";
  if (!tid || !mcpTenantAllowed(tid)) return null;
  const m = await db.membership.findFirst({ where: { userId, tenantId: tid }, select: { role: true, tenant: { select: { kind: true } } } });
  return m && m.tenant.kind === "MERCHANT" && can(m.role, "configure") ? tid : null;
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
): Promise<{ ok: false }> {
  const raw = await requestFrom(fields);
  const userId = (await auth())?.user?.id;
  if (!raw || !userId || !mcpEnabled()) return { ok: false };
  const tid = await ownWorkspace(userId, tenantId);
  const href = tid ? connectStartHref(platform, raw, ack === true) : null;
  if (!tid || !href) return { ok: false };
  await rememberWorkspace(tid);
  redirect(href);
}
