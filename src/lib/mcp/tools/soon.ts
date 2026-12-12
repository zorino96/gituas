// get_coming_soon (MCP): what the user may ask for that Gituas can get from a platform but has no permission for yet. It reads the same list and words as the
// chat's get_coming_soon (src/lib/platform/coming-soon.ts). Read only, free, never counted against the
// monthly allowance; it reads no platform.
import { wrapForModel } from "@/lib/chat/wrap";
import { MCP_RESULT_CHARS } from "@/lib/mcp/tools/reads";
import { can } from "@/lib/workspace/roles";
import { soonEntry } from "@/lib/platform/coming-soon";
import { soonFor } from "@/lib/platform/coming-soon-facts";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { toolText } from "@/lib/mcp/tools/text";


const get_coming_soon: McpToolDef = {
  name: "get_coming_soon",
  title: "What is coming soon",
  description: toolText("get_coming_soon"),
  scope: "read",
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  async run(_args, c) {
    if (!can(c.auth.role, "read")) return { text: "This workspace role may not use this tool.", isError: true };
    try {
      const items = (await soonFor(c.auth.tenantId)).map((id) => soonEntry(id, "en"));
      const data = { count: items.length, coming_soon: items };
      const sentence = items.length
        ? `${items.length} ${items.length === 1 ? "thing is" : "things are"} coming soon to Gituas. If the user asked for one, tell them it is coming soon and offer what works now.`
        : "Nothing is waiting for a platform permission right now.";
      return { text: `${wrapForModel(data, { untrusted: false, maxChars: MCP_RESULT_CHARS })}\n${sentence}` };
    } catch {
      return { text: "Could not read that right now. Try again in a moment.", isError: true };
    }
  },
};

export const soonTools: McpToolDef[] = [get_coming_soon];
