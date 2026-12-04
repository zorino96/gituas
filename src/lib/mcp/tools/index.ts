// The tools /mcp offers. E6 (reads), E7 (writes) and E8 (links) add their lists here. Nothing destructive, standing or money is ever listed.
import { linkTools } from "@/lib/mcp/tools/links";
import { readTools } from "@/lib/mcp/tools/reads";
import { soonTools } from "@/lib/mcp/tools/soon";
import { writeTools } from "@/lib/mcp/tools/writes";
import type { McpToolDef } from "@/lib/mcp/tools/types";

export const mcpTools: McpToolDef[] = [...readTools, ...writeTools, ...linkTools, ...soonTools];
