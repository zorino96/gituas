// RFC 8414 path-insertion form for the resource at /mcp: some clients build this address from the MCP server URL. Same document as the root one.
import { json, preflight } from "@/lib/mcp/http";
import { authorizationServerMetadata } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;
export const GET = () => json(authorizationServerMetadata(), 200, { "cache-control": "public, max-age=300" });
