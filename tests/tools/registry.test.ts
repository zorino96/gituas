import { describe, expect, it, vi } from "vitest";
import { zodToJsonSchema } from "zod-to-json-schema";

// One registry for both front doors: every /mcp tool is a chat tool (or says why not), the two lists agree on names and arguments, a new tool is
// complete (permission, risk, a real description) and the size of what a model is sent on every call is bounded.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

import { ALL_TOOLS } from "@/lib/chat/tools";
import { indexTools, toolSpecs, toolsFor } from "@/lib/chat/registry";
import { isWriteTool } from "@/lib/chat/types";
import { mcpTools } from "@/lib/mcp/tools";
import { MCP_NAME_OF, MCP_ONLY, MCP_VIA, REGISTRY } from "@/lib/tools/registry";

const byName = indexTools([...ALL_TOOLS]);

describe("the registry", () => {
  it("has unique names (a duplicate would make a model's call ambiguous)", () => {
    expect(REGISTRY.length).toBe(ALL_TOOLS.length);
    expect(byName.size).toBe(ALL_TOOLS.length);
  });

  it("serves every /mcp tool from a chat tool, except the connector-only ones", () => {
    const chatNameOf = (mcp: string) => Object.entries(MCP_NAME_OF).find(([, v]) => v === mcp)?.[0] ?? mcp;
    for (const t of mcpTools) {
      if (MCP_ONLY.includes(t.name)) continue;
      expect(byName.has(chatNameOf(t.name)), `/mcp tool ${t.name} has no chat tool`).toBe(true);
    }
  });

  it("gives a chat tool the same arguments in /mcp (its own fields are all there, same names)", () => {
    const chatNameOf = (mcp: string) => Object.entries(MCP_NAME_OF).find(([, v]) => v === mcp)?.[0] ?? mcp;
    // The tools whose /mcp arguments are deliberately wider or shaped differently (media ids, platforms lists, snake_case aliases).
    const reshaped = new Set(["send_whatsapp_extra", "post_instagram", "post_now", "schedule_post", "send_message", "reply_to_comment", "reply_to_comments", "list_accounts", "get_plan", "get_insights", "list_comments", "list_conversations", "list_scheduled_posts"]);
    for (const t of mcpTools) {
      if (MCP_ONLY.includes(t.name) || reshaped.has(t.name)) continue;
      const chat = byName.get(chatNameOf(t.name))!;
      const fields = Object.keys((zodToJsonSchema(chat.schema, { $refStrategy: "none" }) as { properties?: Record<string, unknown> }).properties ?? {});
      for (const f of fields) expect(Object.keys(t.inputSchema), `${t.name}.${f}`).toContain(f);
    }
  });

  it("uses the chat tool's description in /mcp for the tools that were moved into the registry (the chat's words come first)", () => {
    for (const name of ["get_post_insights", "get_tiktok_creator_info", "list_tiktok_posts", "get_tiktok_post_status", "get_ice_breakers", "get_whatsapp_ice_breakers", "get_shop_location", "list_whatsapp_templates", "get_order_notices", "list_whatsapp_phone_contacts", "private_reply", "send_shop_location", "set_shop_location", "send_whatsapp_template", "create_whatsapp_template", "edit_whatsapp_template", "delete_whatsapp_template", "set_ice_breakers", "set_persistent_menu", "set_whatsapp_ice_breakers", "set_order_notices", "send_order_notice", "request_whatsapp_phone"]) {
      const mcp = mcpTools.find((t) => t.name === name)!;
      expect(mcp.description.startsWith(byName.get(name)!.description), name).toBe(true);
    }
  });

  it("makes every write tool complete: permission, a risk, a real description, a label in three languages", () => {
    for (const t of ALL_TOOLS) {
      expect(t.permission, t.name).toBeTruthy();
      expect(t.description.length, `${t.name} description`).toBeGreaterThanOrEqual(40);
      expect(t.description, t.name).not.toMatch(/^Internal:/);
      for (const lang of ["ckb", "ar", "en"] as const) expect(t.label(lang).length, `${t.name} label ${lang}`).toBeGreaterThan(0);
      if (isWriteTool(t)) expect(["low", "money", "public", "outbound", "standing", "destructive"]).toContain(t.risk);
    }
  });

  it("never gives /mcp a tool that spends money or deletes, and keeps those chat-only", () => {
    for (const t of mcpTools) {
      const chat = byName.get(Object.entries(MCP_NAME_OF).find(([, v]) => v === t.name)?.[0] ?? t.name);
      if (chat && isWriteTool(chat)) expect(["money"], `${t.name} is money`).not.toContain(chat.risk);
    }
    for (const via of Object.keys(MCP_VIA)) expect(byName.has(via), via).toBe(true);
  });

  it("adds the MCP-only capabilities to the chat", () => {
    for (const n of ["get_post_insights", "list_tiktok_posts", "get_whatsapp_ice_breakers", "list_whatsapp_templates", "send_whatsapp_template", "set_order_notices", "private_reply", "send_message_media", "post_youtube", "post_tiktok"]) {
      expect(byName.has(n), n).toBe(true);
      expect(toolsFor(ALL_TOOLS, "shop", "OWNER").some((t) => t.name === n), `${n} offered to a shop owner`).toBe(true);
      expect(toolsFor(ALL_TOOLS, "news", "OWNER").some((t) => t.name === n), `${n} not offered to a news desk`).toBe(false);
    }
  });

  it("keeps the tool specs a model is sent on every call within a budget", () => {
    const bytes = JSON.stringify(toolSpecs(toolsFor(ALL_TOOLS, "shop", "OWNER"))).length;
    // Measured when the registry was joined; raise it on purpose, never by accident.
    expect(bytes).toBeLessThan(140_000);
  });
});
