// GET /.well-known/mcp/server-card.json (also /.well-known/mcp.json): what the Gituas MCP server is, in one document an
// AI directory or agent can read before connecting. The tools come from the same list the server registers.
import { NextResponse } from "next/server";

import { mcpEnabled } from "@/lib/mcp/flags";
import { publicTools } from "@/lib/mcp/catalog";
import { MCP_DESCRIPTION, MCP_ENDPOINT, MCP_LOGO_URL, MCP_TITLE, mcpInfoUrl } from "@/lib/mcp/public-info";
import { SERVER_INFO } from "@/lib/mcp/server";
import { MCP_SCOPES } from "@/lib/mcp/tokens";
import { SITE_ORIGIN } from "@/lib/site/langs";

export const dynamic = "force-dynamic";

export function serverCard() {
  return {
    serverInfo: { name: SERVER_INFO.name, title: MCP_TITLE, version: SERVER_INFO.version },
    description: MCP_DESCRIPTION,
    websiteUrl: mcpInfoUrl(),
    icons: [MCP_LOGO_URL],
    transport: { type: "streamable-http", url: MCP_ENDPOINT },
    authentication: { type: "oauth2", protectedResourceMetadata: `${SITE_ORIGIN}/.well-known/oauth-protected-resource`, scopes: [...MCP_SCOPES] },
    tools: publicTools().map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      annotations: { readOnlyHint: t.readOnly, destructiveHint: t.destructive, openWorldHint: t.openWorld },
    })),
  };
}

export function GET(): Response {
  if (!mcpEnabled()) return new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.json(serverCard(), { headers: { "cache-control": "public, max-age=3600, s-maxage=3600", "access-control-allow-origin": "*" } });
}
