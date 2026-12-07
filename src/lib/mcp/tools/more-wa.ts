// The /mcp face of the WhatsApp Batch 2 tools (G-63 to G-70): send_whatsapp_interactive, send_whatsapp_extra, send_voice_note, block_whatsapp_user,
// create_whatsapp_qr, set_whatsapp_profile and the reads get_whatsapp_profile, get_whatsapp_health, get_whatsapp_analytics, get_message_status.
//
// The tools themselves are chat tools (src/lib/chat/tools/more-wa.ts): ONE definition that the in-app chat and /mcp both use, so the name, the
// arguments, the description and the result are the chat's. This file only gives each its MCP face (title, hints, scope) and, for a write, runs it
// through the very same `perform` of writes.ts: the scope and the role are checked, the day's counters are taken (a message to a customer counts with
// the replies and messages; no daily or hourly limit since 2026-12-07), the same request_id within 10 minutes gives the first answer back, the words the owner never
// typed (links, phone numbers, @handles) are removed, and every call is written to the audit log. Every send goes to ONE customer who wrote first.
//
// send_whatsapp_document is chat only: a PDF can be attached in the chat, but /mcp has no way to upload a document.
import { z } from "zod";
import { block_whatsapp_user, create_whatsapp_qr, get_message_status, get_whatsapp_analytics, get_whatsapp_health, get_whatsapp_profile, send_voice_note, send_whatsapp_extra, send_whatsapp_interactive, set_whatsapp_profile } from "@/lib/chat/tools/more-wa";
import type { ReadTool, WriteTool } from "@/lib/chat/types";
import { READ_LIVE, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import type { Spec } from "@/lib/mcp/tools/writes";

/** Reaches a customer at once, or cannot be undone through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** A setting of the shop's WhatsApp number: it sends nothing to a customer and can be changed again. */
const SETTING = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

const requestId = z.string().trim().min(1).max(100).optional().describe("Optional. A unique id you make up for this action: the same id within 10 minutes returns the first result and does nothing twice. Use it when you retry.");
/** /mcp has no card, so these tools end with a request to ask the user first. */
const CONFIRM_FIRST = " It reaches a real customer and cannot be undone, so show the user the exact message and get a clear yes first.";
const PUBLIC_FIRST = " It is public, so show the user the exact text and get a clear yes first.";

const shapeOfWrite = (tool: WriteTool): z.ZodRawShape => (tool.schema as unknown as z.ZodObject<z.ZodRawShape>).shape;

// --- reads ------------------------------------------------------------------------------------------------------------------------------------

const READ_FACE: [ReadTool, string][] = [
  [get_whatsapp_profile, "WhatsApp business profile"],
  [get_whatsapp_health, "WhatsApp number health and limits"],
  [get_whatsapp_analytics, "WhatsApp message and billing statistics"],
  [get_message_status, "WhatsApp delivery status of sent messages"],
];

const readFace = ([tool, title]: [ReadTool, string]): McpToolDef => ({
  name: tool.name,
  title,
  description: tool.description,
  scope: "read",
  inputSchema: shapeOf(tool),
  annotations: READ_LIVE,
  run: (args, c) => runChat(tool, args, c, null),
});

// --- writes -----------------------------------------------------------------------------------------------------------------------------------

function plainSpec(def: { chat: WriteTool; title: string; annotations: McpToolDef["annotations"]; kind: Spec["kind"]; suffix?: string; shape?: z.ZodRawShape; toChat?: Spec["toChat"] }): Spec {
  const shape = def.shape ?? shapeOfWrite(def.chat);
  const keys = Object.keys(shape);
  return {
    name: def.chat.name,
    title: def.title,
    annotations: def.annotations,
    description: def.chat.description + (def.suffix ?? ""),
    scope: "message",
    kind: def.kind,
    chat: def.chat,
    inputSchema: { ...shape, request_id: requestId },
    toChat: def.toChat ?? ((a) => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]))),
  };
}

// A sticker is a media id of the library over /mcp (the chat's `media` is an attachment id).
const { media: _media, ...extraShape } = shapeOfWrite(send_whatsapp_extra);
const EXTRA_KEYS = Object.keys(extraShape);

const specs: Spec[] = [
  plainSpec({ chat: send_whatsapp_interactive, title: "Send a WhatsApp list, link button or location request", annotations: SEND, kind: "message", suffix: CONFIRM_FIRST }),
  plainSpec({
    chat: send_whatsapp_extra,
    title: "Send a WhatsApp contact card, sticker, reaction or quoted reply",
    annotations: SEND,
    kind: "message",
    shape: { ...extraShape, media_id: z.string().trim().min(1).max(60).optional().describe("For sticker: the media id of ONE WebP picture (from list_media or get_upload_link).") },
    toChat: (a, m) => ({ ...(m ? { media: m.id } : {}), ...Object.fromEntries(EXTRA_KEYS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])) }),
    suffix: CONFIRM_FIRST,
  }),
  plainSpec({ chat: send_voice_note, title: "Send a WhatsApp voice note", annotations: SEND, kind: "message", suffix: CONFIRM_FIRST }),
  plainSpec({
    chat: block_whatsapp_user,
    title: "Block or unblock a WhatsApp customer",
    annotations: SEND,
    kind: "change",
    suffix: " Two steps: the first call (without confirm) only says what would happen. Ask the user to confirm, then call again with confirm true.",
  }),
  plainSpec({ chat: create_whatsapp_qr, title: "Make a WhatsApp chat QR code", annotations: SETTING, kind: "change" }),
  plainSpec({ chat: set_whatsapp_profile, title: "Edit the WhatsApp business profile", annotations: SETTING, kind: "change", suffix: PUBLIC_FIRST }),
];

/** Each spec as a tool whose body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
const writeFace = (s: Spec): McpToolDef => ({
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
});

export const moreWaTools: McpToolDef[] = [...READ_FACE.map(readFace), ...specs.map(writeFace)];

// create_whatsapp_qr, set_whatsapp_profile and block_whatsapp_user are exported for the tests that run them through the shared perform.
export const MORE_WA_SPECS: Spec[] = specs;
