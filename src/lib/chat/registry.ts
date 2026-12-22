// Which tools a person's chat is offered, and how they are described to the model.

import { z } from "zod";

import type { ChatToolSpec } from "@/lib/ai/chat";
import type { Role } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";
import { coachEnabled } from "@/lib/coach/enabled";
import { rulesEnabled } from "@/lib/shop/rules/enabled";
import { playbookEnabled } from "@/lib/shop/playbook/flag";
import { RULE_TOOL_NAMES } from "./tools/rules-words";
import { TELEGRAM_BASE_NAMES, TELEGRAM_TOOL_NAMES } from "./tools/more-tg-index";
import type { ChatKind, ChatTool, Risk, WriteTool } from "./types";
import { clockWords, DEFAULT_ZONE } from "@/lib/time-zone";

/** Tool names are unique; a duplicate would make the model's call ambiguous, so it is a programming error. */
export function indexTools(tools: ChatTool[]): Map<string, ChatTool> {
  const map = new Map<string, ChatTool>();
  for (const t of tools) {
    if (map.has(t.name)) throw new Error(`duplicate chat tool: ${t.name}`);
    map.set(t.name, t);
  }
  return map;
}

/** The tools of this kind of workspace that this role may use. The role is checked again when a tool runs. */
export function toolsFor(tools: ChatTool[], kind: ChatKind, role: Role, opts?: { telegram?: boolean | "base" | "full" }): ChatTool[] {
  // The rule tools are offered only while the owner rules are switched on: their specs are about 15 KB on every model call.
  const rules = rulesEnabled();
  const coach = coachEnabled();
  const playbook = playbookEnabled();
  // Telegram tools only for a workspace that has Telegram on: "base" = no bot yet (status and guide only), true / "full" = a bot is connected.
  const tg = opts?.telegram === true ? "full" : opts?.telegram || false;
  return tools.filter(
    (t) =>
      t.kinds.includes(kind) &&
      roleMayUse(role, t) &&
      (rules || !(RULE_TOOL_NAMES as readonly string[]).includes(t.name)) &&
      (coach || (t.name !== "get_coach_note" && t.name !== "get_business_picture")) &&
      (playbook || (t.name !== "get_shop_playbook" && t.name !== "reset_shop_playbook")) &&
      (!TELEGRAM_TOOL_NAMES.has(t.name) || tg === "full" || (tg === "base" && TELEGRAM_BASE_NAMES.has(t.name))),
  );
}

/** The tool definitions in the OpenAI function format every provider accepts. */
/**
 * The openApi3 target writes draft-4 style `exclusiveMinimum: true` + `minimum: n` (from z.number().positive() and similar),
 * which Anthropic refuses ("JSON schema is invalid ... draft 2020-12") and so failed EVERY chat call. Turn it into the
 * 2020-12 form `exclusiveMinimum: n` (same for the maximum), everywhere in the tree.
 */
export function to2020(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(to2020);
  if (!node || typeof node !== "object") return node;
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) o[k] = to2020(v);
  for (const [ex, bound] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]] as const) {
    if (typeof o[ex] === "boolean") {
      if (o[ex] === true && typeof o[bound] === "number") {
        o[ex] = o[bound];
        delete o[bound];
      } else delete o[ex];
    }
  }
  return o;
}

/** What the model is told about these tools. `zone`: the workspace's clock, which the times they take and return are on. */
export function toolSpecs(tools: ChatTool[], zone: string = DEFAULT_ZONE): ChatToolSpec[] {
  return tools.map((t) => {
    const schema = to2020(z.toJSONSchema(t.schema, { target: "openapi-3.0", io: "input", unrepresentable: "any" })) as Record<string, unknown>;
    delete schema.$schema;
    // Every provider wants an object at the root.
    const parameters = schema.type === "object" ? schema : { type: "object", properties: {} };
    return { type: "function", function: { name: t.name, description: clockWords(t.description, zone), parameters } };
  });
}

/** The risk of these arguments (some tools are low when they switch something off and standing when they switch it on). */
export function riskOf(tool: WriteTool, args: unknown): Exclude<Risk, "read"> {
  return tool.riskFor?.(args) ?? (tool.risk as Exclude<Risk, "read">);
}
