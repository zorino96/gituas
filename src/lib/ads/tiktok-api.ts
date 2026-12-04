// The TikTok Marketing API (v1.3) client for stage 2: the advertiser's token, one fetch wrapper, error kinds in plain categories, and
// the request ids that let TikTok de-duplicate a retried create. The request shapes themselves are pure builders in tiktok-terms.ts.
//
// Auth is the header `Access-Token: <token>` (not Bearer). Every answer is HTTP 200 with { code, message, request_id, data };
// code !== 0 is an error. The token is never logged, never put in an error and never returned.

import { createHash } from "node:crypto";

import { db } from "@/lib/db";
import { vaultDecrypt } from "@/lib/vault";

export const API_BASE = "https://business-api.tiktok.com/open_api/v1.3/";
export const CALL_TIMEOUT_MS = 15_000;

export type ApiErrorKind = "token" | "permission" | "budget" | "targeting" | "identity" | "rate" | "server" | "other";
export type ApiResult<T> =
  | { ok: true; data: T }
  /** `unsure`: the call may have reached TikTok (timeout or network cut after sending): the outcome is unknown. */
  | { ok: false; kind: ApiErrorKind; code: number; message: string; unsure?: boolean };

/**
 * A TikTok return code (and its message) as a plain category. VERIFY the numbers against the portal's "Return codes" page before
 * the gate is opened to everyone; a code we do not know falls to "other", which shows TikTok's own words.
 */
export function classify(code: number, message: string): ApiErrorKind {
  const m = message.toLowerCase();
  if (code === 40100 || m.includes("too many requests") || m.includes("rate limit")) return "rate";
  if ([40102, 40104, 40105].includes(code) || m.includes("access token") || m.includes("access_token")) return "token";
  if (code === 40001 || m.includes("permission") || m.includes("no access")) return "permission";
  if (code >= 50000 && code < 60000) return "server";
  if (m.includes("budget")) return "budget";
  if (/identity|tiktok_item_id|item_id|auth_code|authoriz|spark/.test(m)) return "identity";
  if (/location|age_group|interest|gender|targeting|audience/.test(m)) return "targeting";
  return "other";
}

/** Removes the token (and anything that looks like one) from a text before it is stored or shown. 500 characters at most. */
export function cleanMessage(message: unknown, token?: string): string {
  let s = String(message ?? "").replace(/\s+/g, " ").trim();
  if (token) s = s.split(token).join("***");
  return s.replace(/[A-Za-z0-9]{40,}/g, "***").slice(0, 500);
}

/** A numeric request id for one step of one create attempt: the same row and step always give the same id, so TikTok can de-duplicate. */
export function reqId(rowId: string, step: string): string {
  const hex = createHash("sha256").update(`${rowId}:${step}`).digest("hex").slice(0, 16);
  // Always 16 digits, never starting with 0 (TikTok expects a numeric string; VERIFY the accepted length).
  const span = BigInt(10 ** 15);
  return ((BigInt(`0x${hex}`) % span) + span).toString();
}

/** A GET with TikTok's query convention: arrays and objects are JSON-encoded, strings as they are. */
export function buildGetUrl(path: string, params: Record<string, unknown>): string {
  const u = new URL(path.replace(/^\//, ""), API_BASE);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  return u.toString();
}

async function call<T>(method: "GET" | "POST", url: string, token: string, body: unknown, timeoutMs: number): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "Access-Token": token, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (e) {
    // A POST that timed out may still have been done at TikTok.
    return { ok: false, kind: "server", code: -1, message: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network error", unsure: method === "POST" };
  }
  type Envelope = { code?: unknown; message?: unknown; data?: unknown };
  let j: Envelope | null;
  try {
    j = (await res.json()) as Envelope | null;
  } catch {
    j = null;
  }
  if (!res.ok || !j || typeof j.code !== "number") {
    return { ok: false, kind: "server", code: res.status, message: `HTTP ${res.status}`, unsure: method === "POST" && res.status >= 500 };
  }
  if (j.code !== 0) {
    const message = cleanMessage(j.message, token);
    return { ok: false, kind: classify(j.code, message), code: j.code, message };
  }
  return { ok: true, data: (j.data ?? {}) as T };
}

export function ttGet<T>(token: string, path: string, params: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS): Promise<ApiResult<T>> {
  return call<T>("GET", buildGetUrl(path, params), token, undefined, timeoutMs);
}

export function ttPost<T>(token: string, path: string, body: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS): Promise<ApiResult<T>> {
  return call<T>("POST", new URL(path.replace(/^\//, ""), API_BASE).toString(), token, body, timeoutMs);
}

export interface AdsCred {
  advertiserId: string;
  name: string;
  token: string;
}

/** The workspace's connected TikTok advertiser and its token (one per workspace). Null when none, or the token cannot be read. */
export async function loadAdsCred(tenantId: string): Promise<AdsCred | null> {
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId, provider: "TIKTOK_ADS", NOT: { providerAccountId: "unknown" } },
    orderBy: { createdAt: "desc" },
    select: { providerAccountId: true, providerAccountName: true, tokenEncrypted: true },
  });
  if (!cred) return null;
  try {
    return { advertiserId: cred.providerAccountId, name: cred.providerAccountName ?? cred.providerAccountId, token: vaultDecrypt(cred.tokenEncrypted) };
  } catch {
    return null;
  }
}
