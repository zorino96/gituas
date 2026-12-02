import { json, oauthError, preflight, readBody, str } from "@/lib/mcp/http";
import { mcpEnabled } from "@/lib/mcp/flags";
import { revokeToken } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

export async function POST(req: Request) {
  if (!mcpEnabled()) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  try {
    const b = await readBody(req);
    await revokeToken(str(b.token), str(b.client_id) || undefined);
    return json({});
  } catch (e) {
    return oauthError(e);
  }
}
