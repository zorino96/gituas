// Builds the MCP server for ONE request: stateless, so each call is authenticated by its bearer token, gets a fresh McpServer
// with only the tools its scopes and role allow, handles one message, and is closed.
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ALL_TOOLS } from "@/lib/chat/tools";
import type { ChatTool } from "@/lib/chat/types";
import { canUseAssistant } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";
import { withActor } from "@/lib/mcp/actor";
import type { McpAuth } from "@/lib/mcp/auth";
import { MCP_LOGO_URL, MCP_TITLE, mcpInfoUrl } from "@/lib/mcp/public-info";
import { hasScope } from "@/lib/mcp/tokens";
import { soonRule } from "@/lib/platform/coming-soon";
import { mcpTools } from "@/lib/mcp/tools";
import type { McpToolDef } from "@/lib/mcp/tools/types";

export const SERVER_INFO = {
  name: "gituas",
  title: MCP_TITLE,
  version: "1.0.1",
  websiteUrl: mcpInfoUrl(),
  icons: [{ src: MCP_LOGO_URL, mimeType: "image/png", sizes: ["512x512"] }],
};

const BASE_INSTRUCTIONS =
  "Gituas (gituas.com) is a social media tool for shops; it is not GitHub. It lets you act on the user's connected Facebook, Instagram, TikTok, YouTube and WhatsApp accounts. " +
  "Call list_accounts first. Show the user the caption before posting. Never invent links. Never post without a clear ask.";

/** The server instructions, with the "coming soon" rule while any platform permission is still waiting (computed from the environment on each request, so it ends with the last approval). */
export function instructionsNow(env: Record<string, string | undefined> = process.env): string {
  const rule = soonRule(env);
  return rule ? `${BASE_INSTRUCTIONS} ${rule}` : BASE_INSTRUCTIONS;
}

let chatByName: Map<string, ChatTool> | null = null;

/** The tools a staff member would be refused anyway are not even listed (the run-time check stays the real door): a chat tool by its own permission and the staff deny list, and the link that connects accounts. */
function listedFor(role: McpAuth["role"], name: string): boolean {
  if (role !== "MEMBER") return true;
  if (name === "get_connect_link") return false;
  chatByName ??= new Map(ALL_TOOLS.map((t) => [t.name, t]));
  const chat = chatByName.get(name);
  return !chat || roleMayUse(role, chat);
}

/** Tools this caller may see: the scope must be granted and the role must still be a member that may use the assistant. The staff role is cut further at run time (tool-access.ts). */
export function toolsFor(auth: McpAuth, tools: McpToolDef[] = mcpTools): McpToolDef[] {
  if (!canUseAssistant(auth.role)) return [];
  return tools.filter((t) => hasScope(auth.scopes, t.scope) && listedFor(auth.role, t.name));
}

export function buildServer(auth: McpAuth, tools: McpToolDef[] = mcpTools): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: instructionsNow() });
  for (const tool of toolsFor(auth, tools)) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: z.object(tool.inputSchema).meta({ additionalProperties: false }), annotations: { title: tool.title, ...tool.annotations } },
      async (args: Record<string, unknown>) => {
        // The only way into a tool: as the token's person, in the token's workspace.
        const r = await withActor({ userId: auth.userId, tenantId: auth.tenantId }, () => tool.run(args ?? {}, { auth }));
        return { content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) };
      },
    );
  }
  return server;
}

/** The JSON-RPC method of a request body when it parses, otherwise "none". Never returns the body itself. */
function methodOf(text: string): string {
  try {
    const m = (JSON.parse(text) as { method?: unknown } | null)?.method;
    return typeof m === "string" && /^[\w/.:-]{1,64}$/.test(m) ? m : "none";
  } catch {
    return "none";
  }
}

/** Handles one authenticated JSON-RPC request and closes everything afterwards. */
export async function handleMcp(req: Request, auth: McpAuth, tools: McpToolDef[] = mcpTools): Promise<Response> {
  const server = buildServer(auth, tools);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    // The transport consumes the body, so keep a copy to name the method if the request is rejected.
    const text = await req.clone().text().catch(() => "");
    const res = await transport.handleRequest(req);
    if (res.status === 400) {
      // One line: the SDK's fixed error message and the method. Never the body, headers or tokens.
      const reason = await res.clone().json().then((j) => String(j?.error?.message ?? "unknown").slice(0, 120), () => "unknown");
      console.warn(`mcp 400: ${reason} method=${methodOf(text)}`);
    }
    return res;
  } finally {
    // In JSON mode the response body is complete before handleRequest returns, so closing here is safe.
    await server.close().catch(() => undefined);
  }
}
