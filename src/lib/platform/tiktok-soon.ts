// Is "connect a new TikTok account" still coming soon for this workspace? The one server-side answer the connect screens use
// (Settings, chat, the AI-app consent step, the connect hub) and the connect actions check again.
import { isSoon } from "@/lib/platform/coming-soon";
import { loadSoonFacts } from "@/lib/platform/coming-soon-facts";

export async function tiktokConnectSoon(tenantId: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  return isSoon("tiktok_connect", env, await loadSoonFacts(tenantId, env));
}
