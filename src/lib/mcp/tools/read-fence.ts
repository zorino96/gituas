// The fair-use limit on the read tools of /mcp. A read that calls a social platform (stats, insights, comments, conversations, post lists,
// profiles, mentions, health, analytics) takes one place in the day's read count: 300 a day on the Free plan; a paid plan has no daily
// read count (owner decision 2026-12-07; src/lib/mcp/limits.ts takeRead). A read that never leaves Gituas (the plan, the accounts, the uploads, the lists
// Gituas keeps itself, the links and the coming-soon list) is free and not counted. A read that fails or is refused gives its place back.
import { giveBackSlots, takeRead } from "@/lib/mcp/limits";
import type { McpToolDef } from "@/lib/mcp/tools/types";

/** The read tools that never call a social platform. Everything else with scope "read" that only reads is counted. */
export const LOCAL_READS: ReadonlySet<string> = new Set([
  "list_accounts",
  "list_media",
  "get_plan",
  "get_coming_soon",
  "get_connect_link",
  "get_upload_link",
  "get_gituas_help",
  "list_scheduled_posts", // the posts waiting in Gituas's own queue
  "list_tiktok_posts", // the TikTok posts Gituas published itself
  "get_shop_location", // the shop's map pin, stored in Gituas
  "get_order_notices", // the shop's notice settings, stored in Gituas
  "list_whatsapp_phone_contacts", // contacts imported into Gituas
  "get_tiktok_boost_brief", // an AI plan with its own daily analyses
  "list_rules", // the owner's automatic rules, stored in Gituas
  "get_rule",
  "list_rule_runs", // the rules' own log
  // Telegram (TP33): the lists and links Gituas keeps itself; the status, one chat, the channel numbers and the bot profile still ask Telegram or count like their neighbours
  "list_telegram_chats",
  "list_telegram_channels",
  "list_telegram_posts",
  "list_telegram_scheduled",
  "get_telegram_guide",
  "get_telegram_links",
  "get_telegram_owner_alerts", // the owner-alert switches, stored in Gituas
]);

/** True for a read tool that calls a social platform, which the day's read count holds. */
export const isPlatformRead = (t: Pick<McpToolDef, "name" | "scope" | "annotations">): boolean => t.scope === "read" && t.annotations.readOnlyHint && !LOCAL_READS.has(t.name);

/** The same tool, with the day's read count taken before it runs (a refusal is plain text with the pay link on Free). */
export function withReadFence(tool: McpToolDef): McpToolDef {
  if (!isPlatformRead(tool)) return tool;
  return {
    ...tool,
    async run(args, c) {
      const r = await takeRead(c.auth.tenantId, undefined, c.auth.client);
      if (!r.ok) return { text: r.sentence, isError: true };
      let res;
      try {
        res = await tool.run(args, c);
      } catch (e) {
        // A read that threw did not happen either: its place goes back before the error goes on.
        if (r.taken.length) await giveBackSlots(c.auth.tenantId, r.taken);
        throw e;
      }
      if ((res.isError || res.uncounted) && r.taken.length) await giveBackSlots(c.auth.tenantId, r.taken);
      return res;
    },
  };
}
