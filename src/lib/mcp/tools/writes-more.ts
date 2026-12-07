// The write tools of /mcp for the features of Batch 1 of the API coverage plan (G-5 to G-32): a private reply to a commenter, the shop's map pin as
// a WhatsApp location, WhatsApp message templates (send, create, edit, delete), Instagram quick questions and persistent menu, WhatsApp quick
// questions and slash commands, automatic order notices, and asking a buyer for their phone number.
//
// The tools themselves are chat tools (src/lib/chat/tools/writes-more.ts): ONE definition that the in-app chat and /mcp both use, with the same
// name, arguments and description (/mcp only adds what the connector needs: the account arguments, request_id, and a closing sentence about asking
// the user first, because /mcp has no card). Each one is a Spec of writes.ts, so it runs through the very same `perform`: the scope and the role are
// checked, the day's fences are taken (a message to a customer counts with the replies and messages, 300 an hour and 1000 a day; a setting of the shop's
// account counts only in the 1000 changes a day and never uses the Free plan's monthly allowance), the same request_id within 10 minutes gives the first
// answer back, the words the owner never typed (links, phone numbers, @handles) are removed from what a customer will read, and every call is
// written to the audit log. Nothing here sends marketing to many people: every send goes to ONE customer who wrote to the shop first, and there is no
// broadcast tool.
import { z } from "zod";
import {
  createWhatsappTemplate,
  deleteWhatsappTemplate,
  editWhatsappTemplate,
  noticeEvent,
  privateReply,
  requestWhatsappPhone,
  richShape,
  sendOrderNotice,
  sendShopLocation,
  sendWhatsappTemplate,
  setIceBreakers,
  setOrderNotices,
  setPersistentMenu,
  setShopLocation,
  setWhatsappIceBreakers,
} from "@/lib/chat/tools/writes-more";
import type { WriteTool } from "@/lib/chat/types";
import type { Spec } from "@/lib/mcp/tools/writes";
import type { McpToolDef } from "@/lib/mcp/tools/types";

/** Public or outbound at once and not undoable through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** A setting of the shop's account: it sends nothing, and it can be changed again. */
const SETTING = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

const requestId = z.string().trim().min(1).max(100).optional().describe("Optional. A unique id you make up for this action: the same id within 10 minutes returns the first result and does nothing twice. Use it when you retry.");
const conversation = z.string().trim().min(1).max(200).describe("The WhatsApp conversation's id exactly as list_conversations gives it (an item with platform WA). Gituas finds the customer from it; never give a phone number.");
const instagramAccount = z.string().trim().min(1).max(120).optional().describe("Optional. The Instagram account to act as: its id exactly as list_accounts gives it. Needed when several Instagram accounts are connected.");

/** /mcp has no card, so these tools end with a request to ask the user first. */
const CONFIRM_FIRST = " It changes what customers see, so show the user the exact choices and get a clear yes first.";

// --- the specs -----------------------------------------------------------------------------------------------------------------------

/** The chat tool's arguments are the MCP arguments (snake_case) without the request id: unknown keys are dropped by the schema. */
const asIs = (a: Record<string, unknown>): Record<string, unknown> => a;

function spec(def: { name: string; title: string; suffix?: string; annotations: McpToolDef["annotations"]; kind: Spec["kind"]; chat: WriteTool; shape: z.ZodRawShape }): Spec {
  return {
    name: def.name,
    title: def.title,
    annotations: def.annotations,
    description: def.chat.description + (def.suffix ?? ""),
    scope: "message",
    kind: def.kind,
    chat: def.chat,
    inputSchema: { ...def.shape, request_id: requestId },
    toChat: asIs,
  };
}

const platformArg = z.enum(["FB", "IG"]).describe("FB = a Facebook Page comment, IG = an Instagram comment.");

export const MORE_WRITE_SPECS: Spec[] = [
  spec({
    name: "private_reply",
    title: "Send a private message to a commenter",
    annotations: SEND,
    kind: "message",
    chat: privateReply,
    shape: {
      platform: platformArg,
      comment: z.string().trim().min(1).max(120).describe("The comment's id exactly as list_comments gives it."),
      text: z.string().trim().min(1).max(2000).describe("The message, in the language of the comment, as the owner would write it. Instagram: up to 1000 characters, text only."),
      facebook_account: z.string().trim().min(1).max(120).optional().describe("Optional. The Facebook Page to act as: its id exactly as list_accounts gives it. Needed when several Pages are connected."),
      instagram_account: instagramAccount,
    },
    suffix: " With several Pages or Instagram accounts pass facebook_account or instagram_account (ids from list_accounts).",
  }),
  spec({
    name: "send_shop_location",
    title: "Send the shop location on WhatsApp",
    annotations: SEND,
    kind: "message",
    chat: sendShopLocation,
    shape: { conversation },
  }),
  spec({
    name: "set_shop_location",
    title: "Set the shop map pin",
    annotations: SETTING,
    kind: "change",
    chat: setShopLocation,
    shape: {
      location: z.string().trim().max(500).describe("A Google Maps link that holds the coordinates, or the latitude and longitude like 36.19, 44.01. An empty string removes the pin."),
      place: z.string().trim().max(120).optional().describe("Optional name shown with the pin, for example the street or the shop's name."),
    },
  }),
  spec({
    name: "send_whatsapp_template",
    title: "Send a WhatsApp template",
    annotations: SEND,
    kind: "message",
    chat: sendWhatsappTemplate,
    shape: {
      conversation,
      name: z.string().trim().min(1).max(512).describe("The template's name from list_whatsapp_templates."),
      language: z.string().trim().min(2).max(10).describe("The template's language code as listed (for example ar or en_US)."),
      values: z.array(z.string().max(512)).max(20).optional().describe("The values for the template's variables, in the listed order; leave out for a template without variables. Each up to 512 characters."),
    },
  }),
  spec({
    name: "create_whatsapp_template",
    title: "Create a WhatsApp template",
    annotations: SETTING,
    kind: "change",
    chat: createWhatsappTemplate,
    shape: {
      name: z.string().trim().min(1).max(512).describe("The template's name: lower-case letters, digits and underscores."),
      language: z.enum(["ar", "en_US", "en", "tr", "fa"]).describe("The language code. Sorani Kurdish is written under ar."),
      category: z.enum(["MARKETING", "UTILITY"]).describe("UTILITY for order and delivery messages, MARKETING for promotions."),
      ...richShape,
    },
    suffix: " Show the user the exact text first and get a clear yes." + CONFIRM_FIRST,
  }),
  spec({
    name: "edit_whatsapp_template",
    title: "Edit a WhatsApp template",
    annotations: SETTING,
    kind: "change",
    chat: editWhatsappTemplate,
    shape: { template_id: z.string().trim().min(1).max(100).describe("The template's id from list_whatsapp_templates (editable true)."), ...richShape },
    suffix: CONFIRM_FIRST,
  }),
  spec({
    name: "delete_whatsapp_template",
    title: "Delete a WhatsApp template",
    annotations: SEND,
    kind: "change",
    chat: deleteWhatsappTemplate,
    shape: {
      template_id: z.string().trim().min(1).max(100).describe("The template's id from list_whatsapp_templates."),
      confirm: z.boolean().optional().describe("Leave out the first time: the tool then says what would be deleted and does nothing. After the user said yes, call again with confirm true."),
    },
    suffix: " Two steps: the first call (without confirm) only says what would be deleted. Ask the user to confirm, then call again with confirm true.",
  }),
  spec({
    name: "set_ice_breakers",
    title: "Set Instagram quick questions",
    annotations: SETTING,
    kind: "change",
    chat: setIceBreakers,
    shape: {
      ice_breakers: z
        .array(z.object({ question: z.string().trim().min(1).max(80), payload: z.string().trim().max(1000).optional().describe("What comes back when a buyer taps it; the question itself when left out.") }))
        .max(4)
        .describe("Up to 4 quick questions of at most 80 characters. An empty list removes them all. The standard ones use the payloads gt:price:<lang>, gt:delivery:<lang> and gt:order:<lang>, which keep the shop's automatic answers working: get_ice_breakers shows what is set now."),
      instagram_account: instagramAccount,
    },
    suffix: CONFIRM_FIRST,
  }),
  spec({
    name: "set_persistent_menu",
    title: "Set the Instagram chat menu",
    annotations: SETTING,
    kind: "change",
    chat: setPersistentMenu,
    shape: {
      persistent_menu: z
        .array(
          z.object({
            type: z.enum(["postback", "web_url"]),
            title: z.string().trim().min(1).max(30),
            payload: z.string().trim().max(1000).optional().describe("For postback: what comes back when tapped; the title when left out."),
            url: z.string().trim().max(1000).optional().describe("For web_url: an https link."),
          }),
        )
        .max(5)
        .describe("Up to 5 items. An empty list removes the menu."),
      instagram_account: instagramAccount,
    },
    suffix: CONFIRM_FIRST,
  }),
  spec({
    name: "set_whatsapp_ice_breakers",
    title: "Set WhatsApp quick questions",
    annotations: SETTING,
    kind: "change",
    chat: setWhatsappIceBreakers,
    shape: {
      prompts: z.array(z.string().trim().max(80)).max(4).optional().describe("Up to 4 quick questions of at most 80 characters, no emoji. An empty list removes them."),
      commands: z
        .array(z.object({ name: z.string().trim().min(1).max(32).describe("Lower-case letters, digits and underscores, no slash."), hint: z.string().trim().min(1).max(256).describe("What the customer reads in the list, no emoji.") }))
        .max(30)
        .optional()
        .describe("Up to 30 slash commands. An empty list removes them."),
    },
    suffix: CONFIRM_FIRST,
  }),
  spec({
    name: "set_order_notices",
    title: "Set automatic order notices",
    annotations: SETTING,
    kind: "change",
    chat: setOrderNotices,
    shape: {
      enabled: z.boolean().optional().describe("The master switch for automatic notices."),
      confirmed: noticeEvent.describe("The notice for an order set to confirmed. null clears it; leave out to keep it."),
      shipped: noticeEvent.describe("The notice for an order set to shipped (out for delivery). null clears it; leave out to keep it."),
      delivered: noticeEvent.describe("The notice for an order set to delivered. null clears it; leave out to keep it."),
    },
    suffix: CONFIRM_FIRST,
  }),
  spec({
    name: "send_order_notice",
    title: "Send a WhatsApp order notice",
    annotations: SEND,
    kind: "message",
    chat: sendOrderNotice,
    shape: {
      order_id: z.string().trim().min(1).max(60).describe("The order's id."),
      status: z.enum(["confirmed", "shipped", "delivered"]).optional().describe("Which notice; the order's current status when left out."),
    },
  }),
  spec({
    name: "request_whatsapp_phone",
    title: "Ask a customer for their number",
    annotations: SEND,
    kind: "message",
    chat: requestWhatsappPhone,
    shape: { conversation },
  }),
];

/** Each spec as a tool whose body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
export const moreWriteTools: McpToolDef[] = MORE_WRITE_SPECS.map((s) => ({
  name: s.name,
  title: s.title,
  description: s.description,
  scope: s.scope,
  inputSchema: s.inputSchema,
  annotations: s.annotations,
  async run(args, c) {
    const { toolFor } = await import("@/lib/mcp/tools/writes");
    return toolFor(s).run(args, c);
  },
}));
