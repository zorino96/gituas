import { callerKey, json, oauthError, preflight, readBody } from "@/lib/mcp/http";
import { mcpEnabled } from "@/lib/mcp/flags";
import { registerClient } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

export async function POST(req: Request) {
  if (!mcpEnabled()) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  try {
    return json(await registerClient(await readBody(req), callerKey(req)), 201);
  } catch (e) {
    return oauthError(e);
  }
}
