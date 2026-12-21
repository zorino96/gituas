// The Telegram tools as the public site shows them (the /mcp/telegram page, connect-ai, llms.txt). They come from the very list the MCP server offers to a
// workspace that has Telegram on (src/lib/mcp/tools/telegram.ts), so a page never names a tool the AI does not see.
//
// They are kept apart from the public catalog on purpose: `publicTools()` / `toolCount()` (src/lib/mcp/catalog.ts) feed the pinned tool count, the
// discovery card and the directory listings, and Telegram's tools are not in that count. A connection made before Telegram existed has to press Refresh
// before it shows them; the Telegram page says so.

import { telegramTools } from "@/lib/mcp/tools/telegram";
import type { PublicTool } from "@/lib/mcp/catalog";

/** What a page shows of a tool: the catalog's fields without the platform (every tool here is Telegram's). */
export type SiteTool = Omit<PublicTool, "platform">;

export function telegramPublicTools(): SiteTool[] {
  return telegramTools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    readOnly: t.annotations.readOnlyHint,
    destructive: t.annotations.destructiveHint,
    openWorld: t.annotations.openWorldHint,
    scope: t.scope,
  }));
}
