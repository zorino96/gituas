// more_tools: opens one group of tools (src/lib/tools/groups.ts) for the rest of the turn. The tools of a group are not described to the model until
// then, which keeps what is sent on every call small. Free, read only, takes one argument. The loop does the opening (runTurn): this tool names the
// tools that are now available, so the model can call them in its next step.

import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { TOOL_GROUP_NAMES, TOOL_GROUPS } from "@/lib/tools/groups";
import { defineRead, type ReadResult, type ReadTool } from "../types";

const WORKING: Record<Lang, string> = { ckb: "ئامرازەکانی زیاتر ئامادە دەکەم…", ar: "أجهّز أدوات إضافية…", en: "Getting more tools ready…" };

const list = TOOL_GROUP_NAMES.map((g) => `${g}: ${TOOL_GROUPS[g].about}`).join(" ");

export const more_tools: ReadTool = defineRead({
  name: "more_tools",
  description:
    "Opens a group of extra tools; their names and arguments are available from your next step on. Call it when the person asks for something that only one of these groups can do, then call the tool you need. " +
    `Groups: ${list} Free and never counted.`,
  schema: z.object({ group: z.enum(TOOL_GROUP_NAMES) }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => WORKING[lang],
  async run(_ctx, args): Promise<ReadResult> {
    const group = args.group as (typeof TOOL_GROUP_NAMES)[number];
    return { data: { opened: group, tools: [...TOOL_GROUPS[group].tools], note: "These tools are available from your next step. Call the one you need." } };
  },
});

export const GROUP_READ_TOOLS: ReadTool[] = [more_tools];
