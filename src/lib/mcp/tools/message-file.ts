// read_message_file: what a file a customer sent contains (a voice note's words, the picture itself, a video's speech, a document's text), so an
// AI app that sees only "[audio]" or an empty Instagram message can know what the customer said. The reading is src/lib/chat/message-file.ts:
// only messages of the token's own workspace, only the stored file of that message (never an address from the caller). It needs the same role
// as opening a conversation, and it is a platform read (read-fence.ts counts it). What the file says is the customer's: marked untrusted.
import { z } from "zod";
import { takeDaily } from "@/lib/ai/slots";
import { readMessageFile } from "@/lib/chat/message-file";
import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { whole } from "@/lib/chat/wrap";
import { out, READ_LIVE, refuse } from "@/lib/mcp/tools/reads";
import { toolText } from "@/lib/mcp/tools/text";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { can } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";

const conversation = READ_TOOLS.find((t) => t.name === "get_conversation");

/** Files opened a day per workspace, every plan: a picture travels through our server (up to about 2.7 MB each), which we pay for by the gigabyte. */
export const FILE_READS_PER_DAY = 300;

export const read_message_file: McpToolDef = {
  name: "read_message_file",
  title: "Read a customer's file",
  description: toolText("read_message_file"),
  scope: "read",
  inputSchema: {
    message_id: z.string().trim().min(1).max(200),
    platform: z.enum(["FB", "IG", "WA"]).optional(),
  },
  annotations: READ_LIVE,
  async run(args, c) {
    if (!can(c.auth.role, "read") || (conversation && !roleMayUse(c.auth.role, conversation))) return refuse("This workspace role may not use this tool.");
    const parsed = z.object({ message_id: z.string().trim().min(1).max(200), platform: z.enum(["FB", "IG", "WA"]).optional() }).safeParse(args);
    if (!parsed.success) return refuse("Those arguments do not fit this tool. Check the argument names and values and try again.");
    if ((await takeDaily(c.auth.tenantId, "mcp_file_day", 1, FILE_READS_PER_DAY)) < 1) return refuse(`This workspace has opened ${FILE_READS_PER_DAY} customer files today, the most in one day. It starts again at midnight, Baghdad time; everything else keeps working.`);
    const r = await readMessageFile(c.auth.tenantId, parsed.data.message_id, parsed.data.platform);
    if (!r.ok) return refuse(r.reason);
    const { image, note, ...data } = r.file;
    // The customer's words and the document's text whole, with their line breaks: this is the only way to the rest of them.
    const res = out({ ...data, ...(data.transcript ? { transcript: whole(data.transcript) } : {}), ...(data.text ? { text: whole(data.text) } : {}) }, note, true);
    return image ? { ...res, images: [image] } : res;
  },
};
