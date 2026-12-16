// POST /mcp: the Gituas MCP server (Streamable HTTP, stateless, JSON responses). Bearer token or gk_ key only; cookies are ignored.
import { NextResponse } from "next/server";
import { authenticate } from "@/lib/mcp/auth";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { SITE_ORIGIN } from "@/lib/site/langs";
import { MCP_CALLS_PER_DAY, takeCall, takeWorkspaceCall } from "@/lib/mcp/rate";
import { mcpInfoUrl } from "@/lib/mcp/public-info";
import { claudeFilesOn } from "@/lib/mcp/claude-files";
import { handleModern, isModernRequest } from "@/lib/mcp/modern";
import { handleMcp } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const rpcError = (status: number, code: number, message: string, extra: Record<string, string> = {}) =>
  NextResponse.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers: { ...NO_STORE, ...extra } });
const off = () => new NextResponse("Not found", { status: 404, headers: NO_STORE });

export async function POST(req: Request): Promise<Response> {
  if (!mcpEnabled()) return off();
  const auth = await authenticate(req);
  if (!auth) {
    return rpcError(401, -32001, "Sign in again to use Gituas.", {
      "www-authenticate": `Bearer resource_metadata="${SITE_ORIGIN}/.well-known/oauth-protected-resource"`,
    });
  }
  if (!mcpTenantAllowed(auth.tenantId)) return off();
  const wait = takeCall(auth.id);
  if (wait > 0) return rpcError(429, -32002, "Too many calls. Try again in a minute.", { "retry-after": String(wait) });
  const rest = takeWorkspaceCall(auth.tenantId);
  if (rest > 0) return rpcError(429, -32002, `This workspace has made ${MCP_CALLS_PER_DAY} calls in 24 hours, the most allowed; an AI app may be repeating itself. Try again later.`, { "retry-after": String(rest) });
  if (claudeFilesOn() && (await isModernRequest(req))) return handleModern(req, auth);
  return handleMcp(req, auth);
}

// Stateless server: there is no event stream to open and no session to close. A person who opens the address in a
// browser (it asks for text/html and not for an event stream) is sent to the page that explains it.
export async function GET(req: Request): Promise<Response> {
  if (!mcpEnabled()) return off();
  const accept = req.headers.get("accept")?.toLowerCase() ?? "";
  if (accept.includes("text/html") && !accept.includes("text/event-stream")) {
    return new NextResponse(null, { status: 302, headers: { ...NO_STORE, location: mcpInfoUrl() } });
  }
  return new NextResponse(null, { status: 405, headers: { ...NO_STORE, allow: "POST" } });
}

export async function DELETE(): Promise<Response> {
  if (!mcpEnabled()) return off();
  return new NextResponse(null, { status: 200, headers: NO_STORE });
}
