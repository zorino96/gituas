// add_file_from_url: the way a file reaches Gituas from any AI app. A chat app that is not ChatGPT or Claude cannot hand over an attachment, but
// every model can pass an address as text: a link the person shares (Google Drive, Dropbox, any website or storage), or the address of a picture or
// video the model made with another tool. The server fetches it itself, with the same guarded reader and the same checks as add_chat_files
// (public addresses only, every redirect hop checked, what the file is read from its bytes), and stores it like an upload.
import { z } from "zod";
import { wrapForModel } from "@/lib/chat/wrap";
import { db } from "@/lib/db";
import { MAX_CHAT_FILES, download, plainReason, readyFile, FileProblem, type ChatFileDeps } from "@/lib/mcp/tools/chat-files";
import type { McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import { del, put, withRandomSuffix } from "@/lib/storage";
import { takeUploadSpace, uploadRuleFor } from "@/lib/upload-rules";
import { toolText } from "@/lib/mcp/tools/text";
import { nodeTransport } from "@/lib/web/read-page";
import { can } from "@/lib/workspace/roles";

const TOTAL_MS = 50_000;
const NOT_OPEN = "The address did not open a file. It must be public (no sign-in), start with https and lead straight to a picture or video.";

/** The sharing pages of Google Drive and Dropbox give a web page; their direct-download address gives the file. Any other address is kept as it is. */
export function directAddress(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim();
  }
  const host = u.hostname.toLowerCase();
  if (host === "drive.google.com" || host === "docs.google.com") {
    const id = /\/file\/d\/([\w-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get("id");
    if (id) return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
  }
  if (host === "www.dropbox.com" || host === "dropbox.com") {
    u.hostname = "dl.dropboxusercontent.com";
    u.searchParams.delete("dl");
    return u.toString();
  }
  return raw.trim();
}

export function urlFilesTool(deps: ChatFileDeps = { transport: nodeTransport, now: Date.now }): McpToolDef {
  const shape = z.array(z.string().trim().min(1).max(8000)).min(1).max(MAX_CHAT_FILES);
  return {
    name: "add_file_from_url",
    title: "Add files from a link",
    description: toolText("add_file_from_url"),
    scope: "post",
    inputSchema: { urls: shape.describe("The addresses of the pictures or videos, in the order they should appear.") },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    async run(args, c): Promise<McpToolResult> {
      const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });
      if (!can(c.auth.role, "publish")) return refuse("This workspace role may not use this tool.");
      const parsed = shape.safeParse(args.urls);
      if (!parsed.success) return refuse("urls must hold 1 to 10 https addresses of pictures or videos.");
      const ws = { id: c.auth.tenantId, kind: "MERCHANT", role: c.auth.role };
      const deadline = deps.now() + TOTAL_MS;
      const media: { id: string; kind: string }[] = [];
      for (const [i, raw] of parsed.data.entries()) {
        try {
          const { body, ...sort } = await readyFile(await download(directAddress(raw), deps, deadline, NOT_OPEN));
          const key = withRandomSuffix(`merchant/${ws.id}/mcp/${sort.kind}.${sort.ext}`);
          const rule = await uploadRuleFor(ws, key);
          if (body.length > rule.max) throw new FileProblem(`The file is larger than the ${Math.round(rule.max / 1048576)} MB this plan takes.`);
          await takeUploadSpace(ws.id, body.length);
          const stored = await put(key, body, { contentType: sort.type });
          try {
            const row = await db.mcpMedia.create({ data: { tenantId: ws.id, userId: c.auth.userId, url: stored.url, pathname: stored.pathname, kind: sort.kind }, select: { id: true } });
            media.push({ id: row.id, kind: sort.kind });
          } catch (e) {
            await del(key).catch(() => undefined);
            throw e;
          }
        } catch (e) {
          const done = media.length ? ` The ${media.length} before it were stored: ${JSON.stringify(media)}.` : "";
          return refuse(`File ${i + 1} of ${parsed.data.length} was not stored. ${plainReason(e)}${done}`);
        }
      }
      return { text: `${wrapForModel({ media }, { untrusted: false })}\n${media.length === 1 ? "The file is" : "The files are"} in Gituas and ready to post; nothing was published.` };
    },
  };
}

export const urlFileTools: McpToolDef[] = [urlFilesTool()];
