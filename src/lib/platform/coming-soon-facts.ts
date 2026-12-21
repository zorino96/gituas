// The workspace's own facts that decide a "coming soon" (see coming-soon.ts): does a connected Facebook Page already hold read_insights,
// may this workspace connect TikTok through the sandbox, may it create TikTok campaigns before everyone. A failed lookup never grants anything: the capability then stays "coming soon".

import { tiktokAdsCreateAllowed } from "@/lib/ads/tiktok-config";
import { db } from "@/lib/db";
import { activeSoon, sandboxTenants, type SoonFacts, type SoonId } from "@/lib/platform/coming-soon";
import { telegramEnabledFor } from "@/lib/telegram/flag";

export async function loadSoonFacts(tenantId: string, env: Record<string, string | undefined> = process.env): Promise<SoonFacts> {
  const facts: SoonFacts = {
    tiktokSandboxAllowed: sandboxTenants(env).includes(tenantId),
    tiktokAdsCreateAllowed: tiktokAdsCreateAllowed(tenantId, env),
    // Telegram entries show only for a workspace that has Telegram on. Reads process.env like the rest of the flag helpers.
    telegram: telegramEnabledFor(tenantId),
  };
  try {
    const rows = await db.oAuthCredential.findMany({
      where: { tenantId, provider: "META_FACEBOOK", NOT: { providerAccountId: { startsWith: "act_" } } },
      select: { scopes: true },
      take: 25,
    });
    facts.facebookReadInsights = rows.some((r) => (r.scopes ?? []).includes("read_insights"));
  } catch {
    /* unreadable: still coming soon */
  }
  return facts;
}

/** What is still waiting for this workspace, now. */
export async function soonFor(tenantId: string, env: Record<string, string | undefined> = process.env): Promise<SoonId[]> {
  return activeSoon(env, await loadSoonFacts(tenantId, env));
}
