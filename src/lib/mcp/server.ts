// Builds the MCP server for ONE request: stateless, so each call is authenticated by its bearer token, gets a fresh McpServer
// with only the tools its scopes and role allow, handles one message, and is closed.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { can } from "@/lib/newsroom/roles";
import { withActor } from "@/lib/mcp/actor";
import type { McpAuth } from "@/lib/mcp/auth";
import { hasScope } from "@/lib/mcp/tokens";
import { soonRule } from "@/lib/platform/coming-soon";
import { mcpTools } from "@/lib/mcp/tools";
import type { McpToolDef } from "@/lib/mcp/tools/types";

export const SERVER_INFO = { name: "gituas", version: "1.0.0" } as const;

const BASE_INSTRUCTIONS =
  "Gituas (gituas.com) is a social media tool for shops and news pages; it is not GitHub. It lets you act on the user's connected Facebook, Instagram, TikTok, YouTube and WhatsApp accounts. " +
  "Call list_accounts first. Show the user the caption before posting. Never invent links. Never post without a clear ask.";

/** The server instructions, with the "coming soon" rule while any platform permission is still waiting (computed from the environment on each request, so it ends with the last approval). */
export function instructionsNow(env: Record<string, string | undefined> = process.env): string {
  const rule = soonRule(env);
  return rule ? `${BASE_INSTRUCTIONS} ${rule}` : BASE_INSTRUCTIONS;
}

/** Tools this caller may see: the scope must be granted and the role must still be allowed to configure. */
export function toolsFor(auth: McpAuth, tools: McpToolDef[] = mcpTools): McpToolDef[] {
  if (!can(auth.role, "configure")) return [];
  return tools.filter((t) => hasScope(auth.scopes, t.scope));
}

export function buildServer(auth: McpAuth, tools: McpToolDef[] = mcpTools): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: instructionsNow() });
  for (const tool of toolsFor(auth, tools)) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: { title: tool.title, ...tool.annotations } },
      async (args: Record<string, unknown>) => {
        // The only way into a tool: as the token's person, in the token's workspace.
        const r = await withActor({ userId: auth.userId, tenantId: auth.tenantId }, () => tool.run(args ?? {}, { auth }));
        return { content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) };
      },
    );
  }
  return server;
}

/** Handles one authenticated JSON-RPC request and closes everything afterwards. */
export async function handleMcp(req: Request, auth: McpAuth, tools: McpToolDef[] = mcpTools): Promise<Response> {
  const server = buildServer(auth, tools);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } finally {
    // In JSON mode the response body is complete before handleRequest returns, so closing here is safe.
    await server.close().catch(() => undefined);
  }
}
