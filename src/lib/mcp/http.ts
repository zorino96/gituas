// Shared HTTP helpers for the OAuth endpoints: CORS (metadata, register, token, revoke only), no-store JSON, form or JSON bodies.
import { NextResponse } from "next/server";
import { OAuthError } from "@/lib/mcp/oauth";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version, accept",
  "access-control-max-age": "86400",
};

export function preflight(): NextResponse {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { ...CORS, "cache-control": "no-store", pragma: "no-cache", ...extra } });
}

export function oauthError(e: unknown): NextResponse {
  if (e instanceof OAuthError) return json({ error: e.code, error_description: e.description }, e.status);
  return json({ error: "server_error", error_description: "Something went wrong." }, 500);
}

/** Reads a form-urlencoded or JSON body into a flat map. Oversized or malformed bodies read as empty. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const type = req.headers.get("content-type") ?? "";
  try {
    const text = await req.text();
    if (text.length > 16_384) return {};
    if (type.includes("application/json")) {
      const v = JSON.parse(text);
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    }
    return Object.fromEntries(new URLSearchParams(text));
  } catch {
    return {};
  }
}

export const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Caller key for rate limiting; only its hash is ever stored. */
export function callerKey(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
}
