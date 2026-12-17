// The tools /mcp offers: reads, the Batch 1 reads (reads-more), the four core writes, the Batch 1 writes (writes-more), the per-platform extras (more-fb, more-ig, more-yt-tt, more-wa), reply_to_comments (more-comments: the one bulk tool, many replies to comments in a single call), the links and the owner's automatic rules (rules.ts: create and resume take a confirm_token, since 2026-12-16). No autopilot, product, order-status, disconnect, money or broadcast/marketing-campaign tool is ever listed.
import { linkTools } from "@/lib/mcp/tools/links";
import { withReadFence } from "@/lib/mcp/tools/read-fence";
import { moreCommentTools } from "@/lib/mcp/tools/more-comments";
import { moreFbTools } from "@/lib/mcp/tools/more-fb";
import { moreIgTools } from "@/lib/mcp/tools/more-ig";
import { moreYtTtTools } from "@/lib/mcp/tools/more-yt-tt";
import { moreWaTools } from "@/lib/mcp/tools/more-wa";
import { read_message_file } from "@/lib/mcp/tools/message-file";
import { readTools } from "@/lib/mcp/tools/reads";
import { ruleTools } from "@/lib/mcp/tools/rules";
import { moreReadTools } from "@/lib/mcp/tools/reads-more";
import { urlFileTools } from "@/lib/mcp/tools/url-files";
import { soonTools } from "@/lib/mcp/tools/soon";
import { withParamText } from "@/lib/mcp/tools/text";
import { writeTools } from "@/lib/mcp/tools/writes";
import { moreWriteTools } from "@/lib/mcp/tools/writes-more";
import type { McpToolDef } from "@/lib/mcp/tools/types";

// Every tool gets the /mcp wording of its arguments (text.ts: facts only, never the chat's instructions to its own model). The reads that call a
// social platform are held by the day's fair-use count (read-fence.ts); the other tools pass through unchanged.
export const mcpTools: McpToolDef[] = [...readTools, read_message_file, ...moreReadTools, ...writeTools, ...moreWriteTools, ...linkTools, ...soonTools, ...moreFbTools, ...moreIgTools, ...moreYtTtTools, ...moreWaTools, ...moreCommentTools, ...ruleTools, ...urlFileTools]
  .map(withParamText)
  .map(withReadFence);
