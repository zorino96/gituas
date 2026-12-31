// The 2026-07-28 revision of MCP on the same address, needed for Claude's file transfers and served only while MCP_CLAUDE_FILES is set. Every request
// of an older revision keeps going to handleMcp untouched. Here tools/list and tools/call are handed to that very same server as one inner request,
// so a tool's text, limits, permissions and answers cannot differ between the two; only add_chat_files is answered here.
import { createMcpHandler, isLegacyRequest, ProtocolError, Server } from "@modelcontextprotocol/server";
import type { McpAuth } from "@/lib/mcp/auth";
import { CLAUDE_FILE_INPUT, CLAUDE_FILE_TOOL, claudeFileCall, claudeFilesFor, FILES_EXTENSION } from "@/lib/mcp/claude-files";
import { handleMcp, instructionsFor, SERVER_INFO, toolsFor } from "@/lib/mcp/server";

const REVISION = "2026-07-28";
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

export const isModernRequest = async (req: Request): Promise<boolean> => req.method === "POST" && !(await isLegacyRequest(req).catch(() => true));

async function inner(auth: McpAuth, method: string, params: Json): Promise<Json> {
  const res = await handleMcp(
    new Request("https://gituas.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    auth,
  );
  const body = obj(await res.json());
  if (body.error) {
    const e = obj(body.error);
    throw new ProtocolError(Number(e.code) || -32603, String(e.message ?? "Failed"));
  }
  return obj(body.result);
}

/** Whether this call says the app can upload. A "revision" we do not know means: treat the extension as not declared. */
function declaresUpload(envelope: Json): boolean {
  if (String(envelope["io.modelcontextprotocol/protocolVersion"] ?? "") < REVISION) return false;
  const files = obj(obj(obj(envelope["io.modelcontextprotocol/clientCapabilities"]).extensions)[FILES_EXTENSION]);
  return !("revision" in files) && !!files.upload && typeof files.upload === "object" && !Array.isArray(files.upload);
}

function serverFor(auth: McpAuth): Server {
  const server = new Server(SERVER_INFO, { capabilities: { tools: {}, resources: {}, extensions: { [FILES_EXTENSION]: { upload: {} } } }, instructions: instructionsFor(auth) });
  // The in-chat upload box (upload-app.ts) is a resource of the same inner server.
  server.setRequestHandler("resources/list", async () => (await inner(auth, "resources/list", {})) as never);
  server.setRequestHandler("resources/read", async (request) => (await inner(auth, "resources/read", { uri: request.params.uri })) as never);
  server.setRequestHandler("tools/list", async () => {
    const { tools } = (await inner(auth, "tools/list", {})) as { tools: Json[] };
    const out = tools.map((t) => (t.name === CLAUDE_FILE_TOOL && claudeFilesFor(auth) ? { ...t, inputSchema: CLAUDE_FILE_INPUT } : t));
    // The list depends on the person's role and permissions, so nobody else may be given it from a cache.
    return { tools: out, cacheScope: "private", ttlMs: 300_000 } as never;
  });
  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    // Offered means: the workspace is let in, the permission to post was granted and the role allows it.
    const ours = name === CLAUDE_FILE_TOOL && claudeFilesFor(auth) && toolsFor(auth).some((t) => t.name === name);
    if (!ours) return (await inner(auth, "tools/call", { name, arguments: args ?? {} })) as never;
    const state = ctx.mcpReq.requestState();
    const canUpload = declaresUpload(obj(ctx.mcpReq.envelope));
    // One line per call (no ids, no file names): whether the app said it can upload, and which step this is.
    console.warn(`mcp add_chat_files: upload=${canUpload ? "declared" : "not declared"} step=${state === undefined ? "first" : "second"}`);
    const r = await claudeFileCall(auth, args, { canUpload, requestState: state === undefined ? undefined : String(state) });
    if (r.kind === "mismatch") throw new ProtocolError(-32602, "requestState does not belong to this call, or it has expired or was used.");
    if (r.kind === "unsupported") {
      throw new ProtocolError(-32021, "This app can't send files to this connector, so the tool didn't run.", { requiredCapabilities: { extensions: { [FILES_EXTENSION]: { upload: {} } } } });
    }
    // The SDK refuses an upload request without a content list.
    if (r.kind === "upload") return { resultType: "upload_required", content: [], uploads: r.uploads, requestState: r.requestState } as never;
    return { resultType: "complete", content: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}) } as never;
  });
  return server;
}

/** Whether this request's own _meta says the app can send files. Read from a copy of the body; a body that does not parse says no. */
async function requestDeclaresUpload(req: Request): Promise<boolean> {
  try {
    const body = obj(await req.clone().json());
    return declaresUpload(obj(obj(body.params)._meta));
  } catch {
    return false;
  }
}

/** Why the library answered 400: its error code and the fixed first two parts of its sentence. What follows can quote a header, so it is left out. */
async function reasonOf(res: Response): Promise<string> {
  const e = obj(obj(await res.clone().json().catch(() => null)).error);
  const said = String(e.message ?? "unknown").replace(/\s+/g, " ").split(": ").slice(0, 2).join(": ").slice(0, 120);
  return `${Number(e.code) || "no code"} ${said}`;
}

export async function handleModern(req: Request, auth: McpAuth): Promise<Response> {
  // A Gemini request that declares file uploads gets add_chat_files and the chat-file rule (claude-files.ts), the rest the website note (file-hints.ts).
  const who: McpAuth = auth.fromGemini && (await requestDeclaresUpload(req)) ? { ...auth, uploadDeclared: true } : auth;
  // No tool list ever changes while a person is connected, so no subscription stream is kept open.
  const handler = createMcpHandler(() => serverFor(who), { legacy: "reject", responseMode: "json", maxSubscriptions: 0 });
  const res = await handler.fetch(req);
  // The library's own reason (a missing field, a version, a method name), so a turned-back request can be explained later.
  if (res.status === 400) console.warn(`mcp 400 (2026-07-28): ${await reasonOf(res)}`);
  return res;
}
