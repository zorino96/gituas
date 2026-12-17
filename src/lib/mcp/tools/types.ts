// What an MCP tool is. E6-E8 add tools to the list in ./index.ts; server.ts registers the ones the caller's scopes and role allow.
import type { z } from "zod";
import type { McpAuth } from "@/lib/mcp/auth";
import type { McpScope } from "@/lib/mcp/tokens";

export interface McpToolCtx {
  auth: McpAuth;
}

export interface McpToolResult {
  /** Compact JSON plus one plain sentence. */
  text: string;
  /** Pictures sent with the text as MCP image content (base64), e.g. a picture a customer sent (read_message_file). */
  images?: { data: string; mimeType: string }[];
  isError?: boolean;
  /** Set when the connection lacks this scope: ChatGPT is then told to offer the sign-in again (server.ts). */
  needsScope?: McpScope;
  /** Nothing was read (e.g. a "coming soon" answer): the day's read count gives back the place it took (read-fence.ts). */
  uncounted?: boolean;
  /** The result's _meta: read by an app's in-chat view (upload-app.ts), not shown to the model. */
  meta?: Record<string, unknown>;
}

export interface McpToolDef {
  /** snake_case. */
  name: string;
  /** Short human title (Claude and ChatGPT directories require one per tool). */
  title: string;
  description: string;
  /** The scope a token needs to see and call this tool. */
  scope: McpScope;
  /** Zod raw shape (object of field schemas), reused from the chat tool where one exists. */
  inputSchema: Record<string, z.ZodType>;
  /** All three hints are always explicit true/false (ChatGPT directory). The title is added when the tool is registered. */
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  /** Extra _meta of the tool's listing (ChatGPT reads the names of file arguments there). */
  meta?: Record<string, unknown>;
  /** Runs inside withActor, so currentWorkspace() and the chat tools act as the token's person. */
  run(args: Record<string, unknown>, ctx: McpToolCtx): Promise<McpToolResult>;
}
