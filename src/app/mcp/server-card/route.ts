// GET /mcp/server-card: the server card in the shape of the MCP standard (SEP-2127, schema v1), for lists and clients that find the
// server through /.well-known/ai-catalog.json. The older card with every tool stays at /.well-known/mcp/server-card.json.
import { NextResponse } from "next/server";

import { mcpEnabled } from "@/lib/mcp/flags";
import { MCP_ENDPOINT, MCP_LOGO_URL, MCP_NAME, MCP_REPOSITORY_URL, MCP_SHORT_DESCRIPTION, MCP_TITLE, mcpInfoUrl } from "@/lib/mcp/public-info";
import { SERVER_INFO } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

export function GET(): Response {
  if (!mcpEnabled()) return new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const card = {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: MCP_NAME,
    title: MCP_TITLE,
    description: MCP_SHORT_DESCRIPTION,
    version: SERVER_INFO.version,
    websiteUrl: mcpInfoUrl(),
    repository: { url: MCP_REPOSITORY_URL, source: "github" },
    icons: [{ src: MCP_LOGO_URL, mimeType: "image/png", sizes: ["512x512"] }],
    remotes: [{ type: "streamable-http", url: MCP_ENDPOINT }],
  };
  return new NextResponse(JSON.stringify(card), {
    headers: { "content-type": "application/mcp-server-card+json", "cache-control": "public, max-age=3600, s-maxage=3600", "access-control-allow-origin": "*" },
  });
}
