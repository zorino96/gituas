// PUT /api/mcp/file?t=...: where Anthropic's servers send one file of a Claude conversation (src/lib/mcp/claude-files.ts). The address is the only
// credential: made for one file, one person and one workspace, spent by its first use. The proxy skips this path: it would cut a body at 10 MB.
import { claudeFilesOn, receiveChatFile } from "@/lib/mcp/claude-files";
import { mcpEnabled } from "@/lib/mcp/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(req: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!mcpEnabled() || !claudeFilesOn()) return new Response(null, { status: 404, headers });
  try {
    return new Response(null, { status: await receiveChatFile(req, new URL(req.url).searchParams.get("t")), headers });
  } catch (e) {
    console.error("mcp file:", e instanceof Error ? e.name : "failed");
    return new Response(null, { status: 500, headers });
  }
}
