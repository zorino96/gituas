import { redirect } from "next/navigation";

import { getLang } from "@/lib/i18n";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { requireWorkspace } from "../data";
import { loadAiApp } from "./load";
import { AiAppView } from "./view";

export const dynamic = "force-dynamic";

/** "Your AI app" (MCP): the three steps to use Gituas from Claude or another AI app, and what it is doing there. */
export default async function AiAppPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const ws = await requireWorkspace("/app/mcp");
  // Where the server's AI-app side is off there is nothing to show (and /app never sends anyone here then, so no loop).
  if (ws.kind !== "MERCHANT" || !mcpEnabled() || !mcpTenantAllowed(ws.id)) redirect("/app");
  const [sp, data] = await Promise.all([searchParams, getLang().then((lang) => loadAiApp(ws, lang))]);
  return <AiAppView data={data} connected={sp.connected} connectError={sp.error} />;
}
