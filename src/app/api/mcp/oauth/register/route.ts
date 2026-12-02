import { callerKey, json, oauthError, preflight, readBody } from "@/lib/mcp/http";
import { registerClient } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

export async function POST(req: Request) {
  try {
    return json(await registerClient(await readBody(req), callerKey(req)), 201);
  } catch (e) {
    return oauthError(e);
  }
}
