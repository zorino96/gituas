import { describe, expect, it, vi } from "vitest";

// Which of the real /mcp tools the day's read fence holds. A platform read is held; a plan, account, upload, link or coming-soon read is not,
// and no write is ever held by it. A new read tool must be put in one of the two lists on purpose.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

import { mcpTools } from "@/lib/mcp/tools";
import { isPlatformRead } from "@/lib/mcp/tools/read-fence";

const PLATFORM = [
  "list_comments",
  "list_conversations",
  "read_message_file",
  "get_insights",
  "get_post_insights",
  "get_tiktok_creator_info",
  "get_tiktok_post_status",
  "get_ice_breakers",
  "get_whatsapp_ice_breakers",
  "list_whatsapp_templates",
  "list_facebook_posts",
  "get_page_info",
  "get_messenger_profile",
  "get_page_signals",
  "list_instagram_mentions",
  "get_instagram_story_insights",
  "get_instagram_best_time",
  "get_instagram_profile",
  "get_youtube_video_stats",
  "get_whatsapp_profile",
  "get_whatsapp_health",
  "get_whatsapp_analytics",
  "get_message_status",
  // may look a named post up on Meta
  "preview_rule",
];
const LOCAL = [
  "list_accounts",
  "list_scheduled_posts",
  "list_media",
  "get_plan",
  "get_coming_soon",
  "get_tiktok_boost_brief",
  "list_tiktok_posts",
  "get_shop_location",
  "get_order_notices",
  "list_whatsapp_phone_contacts",
  // the owner's automatic rules and their log, stored in Gituas
  "list_rules",
  "get_rule",
  "list_rule_runs",
];

describe("the read fence on the real tool list", () => {
  const readsOnly = mcpTools.filter((t) => t.scope === "read" && t.annotations.readOnlyHint);

  it("holds exactly the platform reads", () => {
    expect(readsOnly.filter(isPlatformRead).map((t) => t.name).sort()).toEqual([...PLATFORM].sort());
  });

  it("leaves the local reads, the links and every write alone", () => {
    expect(mcpTools.filter((t) => !isPlatformRead(t) && t.scope === "read" && t.annotations.readOnlyHint).map((t) => t.name).sort()).toEqual([...LOCAL].sort());
    expect(mcpTools.filter((t) => t.scope !== "read" || !t.annotations.readOnlyHint).some(isPlatformRead)).toBe(false);
  });
});
