// The /mcp face of the two shop playbook tools. The tools themselves are the chat tools (reads-playbook.ts, writes-playbook.ts); the
// descriptions here are /mcp's own (facts only). NOT part of `mcpTools` (that array feeds the public catalog and the pinned counts):
// server.ts `offered()` appends this list only while PLAYBOOK_ENABLED=1. The read never calls a platform, so it has no read fence.
import { z } from "zod";

import { PLAYBOOK_READ_TOOLS } from "@/lib/chat/tools/reads-playbook";
import { PLAYBOOK_WRITE_TOOLS } from "@/lib/chat/tools/writes-playbook";
import { READ_ONLY, runChat } from "@/lib/mcp/tools/reads";
import { REQUEST_ID_TEXT } from "@/lib/mcp/tools/text";
import type { McpToolDef } from "@/lib/mcp/tools/types";

const [read] = PLAYBOOK_READ_TOOLS;
const [write] = PLAYBOOK_WRITE_TOOLS;

const getFace: McpToolDef = {
  name: read.name,
  title: "Shop playbook",
  description:
    "Returns what Gituas learned from the shop's past buyer chats: the questions buyers ask most, reply habits that work, the busiest hours and up to three tips, with the date of the last update.",
  scope: "read",
  inputSchema: {},
  annotations: READ_ONLY,
  run: (args, c) => runChat(read, args, c, null),
};

const resetAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const resetText = "Erases what was learned from the shop's past buyer chats. Learning starts again from new messages; the chats themselves are kept.";

/** The body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
const resetFace: McpToolDef = {
  name: write.name,
  title: "Reset the shop playbook",
  description: resetText,
  scope: "message",
  inputSchema: { request_id: z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT) },
  annotations: resetAnnotations,
  async run(args, c) {
    const { toolFor } = await import("@/lib/mcp/tools/writes");
    return toolFor({
      name: write.name,
      title: "Reset the shop playbook",
      description: resetText,
      annotations: resetAnnotations,
      scope: "message",
      kind: "change",
      chat: write,
      inputSchema: resetFace.inputSchema,
      toChat: () => ({}),
    }).run(args, c);
  },
};

export const playbookTools: McpToolDef[] = [getFace, resetFace];
