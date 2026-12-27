// GET /.well-known/ai-catalog.json: what this site offers to AI apps, in the AI Catalog standard (ai-catalog.io). PulseMCP and other
// lists read it to add the server; its one entry points to the standard server card.
import { NextResponse } from "next/server";

import { mcpEnabled } from "@/lib/mcp/flags";
import { MCP_CARD_URL, MCP_SHORT_DESCRIPTION, MCP_TITLE, mcpInfoUrl } from "@/lib/mcp/public-info";
import { SITE_ORIGIN } from "@/lib/site/langs";

export const dynamic = "force-dynamic";

export function GET(): Response {
  if (!mcpEnabled()) return new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const catalog = {
    specVersion: "1.0",
    host: { displayName: MCP_TITLE, identifier: SITE_ORIGIN, documentationUrl: mcpInfoUrl() },
    entries: [
      {
        identifier: "urn:air:gituas.com:mcp:gituas",
        type: "application/mcp-server-card+json",
        url: MCP_CARD_URL,
        displayName: MCP_TITLE,
        description: MCP_SHORT_DESCRIPTION,
      },
    ],
  };
  return new NextResponse(JSON.stringify(catalog), {
    headers: { "content-type": "application/ai-catalog+json", "cache-control": "public, max-age=3600, s-maxage=3600", "access-control-allow-origin": "*" },
  });
}
