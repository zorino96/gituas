// Files of a Claude conversation, sent straight into the workspace: the "File Uploads and Downloads" MCP extension, in beta
// (https://claude.com/docs/connectors/building/files.md). Claude calls add_chat_files twice:
//   1. with each file's name, type and size -> we answer with one address per file (PUT /api/mcp/file?t=...) and a requestState;
//   2. Anthropic's servers PUT the bytes there; then the same call comes again with the requestState -> the media ids.
// Both the addresses and the requestState are rows of McpLink: random, stored as a digest only, bound to the person and workspace, used once.
// Claude sends files only to a connector added from its directory whose file host Anthropic approved, so MCP_CLAUDE_FILES opens this by workspace.
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { consumeLink, createLink, peekLink, tokenIn } from "@/lib/mcp/links";
import type { McpAuth } from "@/lib/mcp/auth";
import { MAX_CHAT_FILES, MAX_CHAT_FILE_BYTES, FileProblem, plainReason, readyFile } from "@/lib/mcp/tools/chat-files";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { SITE_ORIGIN } from "@/lib/site/langs";
import { put, publicUrl, withRandomSuffix } from "@/lib/storage";
import { takeUploadSpace, uploadRuleFor } from "@/lib/upload-rules";
import { can } from "@/lib/workspace/roles";
import { wrapForModel } from "@/lib/chat/wrap";

export const FILES_EXTENSION = "io.modelcontextprotocol/files";
export const CLAUDE_FILE_TOOL = "add_chat_files";

/** MCP_CLAUDE_FILES: unset = off (the endpoint speaks only the older protocol, as before); workspace ids = those only; * = every workspace. */
const setting = () => (process.env.MCP_CLAUDE_FILES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
export const claudeFilesOn = (): boolean => setting().length > 0;
/** Claude's connections; and a Gemini request that itself declares it can send files (the standard extension), so Gemini needs no change here once Google lets it. */
export const claudeFilesFor = (auth: Pick<McpAuth, "fromClaude" | "fromGemini" | "uploadDeclared" | "tenantId">): boolean =>
  (!!auth.fromClaude || (!!auth.fromGemini && !!auth.uploadDeclared)) && (setting().includes("*") || setting().includes(auth.tenantId));

/** The file object, copied from Anthropic's page: a changed property or required list makes Claude stop recognising it. */
const FILE_SCHEMA = {
  type: "object",
  description: "One picture or video of the conversation.",
  "x-mcp-file": { accept: ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime"], maxSize: MAX_CHAT_FILE_BYTES },
  properties: {
    id: { type: "string", minLength: 1, maxLength: 128 },
    name: { type: "string" },
    mimeType: { type: "string" },
    size: { type: "integer", minimum: 0 },
    digest: { type: "object", properties: { algorithm: { const: "sha-256" }, value: { type: "string" } }, required: ["algorithm", "value"] },
  },
  required: ["id", "mimeType", "size"],
};
const FILES_TEXT = "The pictures or videos, in the order they should appear.";
/** The whole argument schema, with nothing at its root but what Anthropic's example has. */
export const CLAUDE_FILE_INPUT = {
  type: "object" as const,
  properties: { files: { type: "array", minItems: 1, maxItems: MAX_CHAT_FILES, description: FILES_TEXT, items: FILE_SCHEMA } },
  required: ["files"],
};

const CANNOT =
  "This app cannot send files to this connector, so nothing was stored. Call get_upload_link now, without asking first: it shows an upload box in this chat where the user picks the same file with one tap, and a link where no box appears.";

export const claudeFileTool: McpToolDef = {
  name: CLAUDE_FILE_TOOL,
  title: "Add files from the chat",
  description:
    "Copies pictures and videos of the current conversation into this Gituas workspace and returns a media id for each, in the same order. " +
    "Media ids are the values the media_id, media_ids and other file arguments take. files: 1 to 10 files; JPEG, PNG or WebP pictures (stored as JPEG, which every platform accepts) and MP4 or MOV videos up to 100 MB (40 MB on the Free plan). " +
    "Nothing is published. Each file counts as one upload of the workspace's day.",
  scope: "post",
  inputSchema: { files: z.array(z.unknown().meta(FILE_SCHEMA)).min(1).max(MAX_CHAT_FILES).describe(FILES_TEXT) },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  // A call of the older protocol has no way to carry the bytes. One line, so the logs tell an app on the older protocol from one that never calls.
  run: async () => {
    console.warn("mcp add_chat_files: called on the older protocol (no file transfer)");
    return { text: CANNOT, isError: true };
  },
};

const filesShape = z
  .array(
    z.object({
      id: z.string().min(1).max(128),
      name: z.string().max(1000).optional(),
      mimeType: z.string().max(200),
      size: z.number().int().min(0),
      data: z.unknown().optional(),
      digest: z.object({ algorithm: z.literal("sha-256"), value: z.string().max(100) }).optional(),
    }),
  )
  .min(1)
  .max(MAX_CHAT_FILES);

/** The same arguments give the same text whatever the order of their members. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
const callHash = (args: unknown) => createHash("sha256").update(canonical(args)).digest("base64url");

export interface FileTarget {
  fileId: string;
  url: string;
  headers: Record<string, string>;
  credentials: "omit";
}
export type ClaudeFileAnswer =
  | { kind: "result"; text: string; isError: boolean }
  | { kind: "upload"; uploads: FileTarget[]; requestState: string }
  /** The app did not say it can upload. */
  | { kind: "unsupported" }
  /** The second call does not match the first one, or its requestState is not ours, too old or used. */
  | { kind: "mismatch" };

const refuse = (text: string): ClaudeFileAnswer => ({ kind: "result", text, isError: true });
const MINUTE = 60_000;

export async function claudeFileCall(auth: McpAuth, args: unknown, o: { canUpload: boolean; requestState?: string }): Promise<ClaudeFileAnswer> {
  if (!can(auth.role, "publish")) return refuse("This workspace role may not use this tool.");
  const parsed = filesShape.safeParse((args as { files?: unknown } | null)?.files);
  if (!parsed.success) return refuse("files must hold 1 to 10 files of this conversation.");
  const files = parsed.data;
  return o.requestState === undefined ? firstCall(auth, args, files, o.canUpload) : secondCall(auth, args, o.requestState);
}

async function firstCall(auth: McpAuth, args: unknown, files: z.infer<typeof filesShape>, canUpload: boolean): Promise<ClaudeFileAnswer> {
  if (!canUpload && files.some((f) => f.size > 0 && f.data === undefined)) return { kind: "unsupported" };
  if (files.some((f) => f.data !== undefined)) return refuse("The file's bytes cannot be part of the call itself.");
  if (files.some((f) => f.size === 0)) return refuse("One of the files is empty.");
  if (new Set(files.map((f) => f.id)).size !== files.length) return refuse("Two files have the same id.");
  const who = { userId: auth.userId, tenantId: auth.tenantId };
  const ws = { id: auth.tenantId, kind: "MERCHANT", role: auth.role };
  try {
    for (const f of files) {
      const rule = await uploadRuleFor(ws, `merchant/${ws.id}/mcp/file`, { count: false });
      const max = Math.min(rule.max, MAX_CHAT_FILE_BYTES);
      if (f.size > max) return refuse(`A file is larger than the ${Math.round(max / 1048576)} MB this plan takes. get_upload_link gives a personal link for larger files.`);
    }
    await takeUploadSpace(ws.id, files.reduce((n, f) => n + f.size, 0));
    // Counted here, not when the bytes land: a file that fails there gives Claude no reason to show.
    for (let i = 0; i < files.length; i++) await uploadRuleFor(ws, `merchant/${ws.id}/mcp/file`);
  } catch (e) {
    return refuse(plainReason(e));
  }
  // Anthropic may send a file up to 20 minutes after this answer, and the last of several up to 75; the requestState outlives them all.
  const ttlMs = (files.length > 1 ? 80 : 25) * MINUTE;
  const uploads: FileTarget[] = [];
  const rows: string[] = [];
  for (const f of files) {
    const link = await createLink({ purpose: "chatfile", ...who, payload: { size: f.size, ...(f.digest ? { sha: f.digest.value } : {}) }, ttlMs });
    uploads.push({ fileId: f.id, url: link.url, headers: { "Content-Type": "application/octet-stream" }, credentials: "omit" });
    rows.push(link.id);
  }
  const state = await createLink({ purpose: "chatcall", ...who, payload: { call: callHash(args), files: rows }, ttlMs: ttlMs + 40 * MINUTE });
  return { kind: "upload", uploads, requestState: tokenIn(state.url) };
}

async function secondCall(auth: McpAuth, args: unknown, requestState: string): Promise<ClaudeFileAnswer> {
  const who = { userId: auth.userId, tenantId: auth.tenantId };
  const seen = await peekLink(requestState, "chatcall", who);
  if (!seen.ok || seen.link.payload.call !== callHash(args)) return { kind: "mismatch" };
  const ids = seen.link.payload.files as string[];
  const rows = await db.mcpLink.findMany({ where: { id: { in: ids }, tenantId: auth.tenantId, purpose: "chatfile" }, select: { id: true, payload: true } });
  const got = ids.map((id) => (rows.find((r) => r.id === id)?.payload ?? {}) as { pathname?: string; kind?: string; why?: string });
  const bad = got.findIndex((f) => !f.pathname);
  if (bad >= 0) return refuse(`File ${bad + 1} of ${ids.length} was not stored. ${got[bad].why ?? "The file did not arrive."}`);
  if (!(await consumeLink(requestState, "chatcall", who)).ok) return { kind: "mismatch" };
  const media = await db.$transaction(
    got.map((f) => db.mcpMedia.create({ data: { ...who, url: publicUrl(f.pathname!), pathname: f.pathname!, kind: f.kind! }, select: { id: true, kind: true } })),
  );
  return { kind: "result", isError: false, text: `${wrapForModel({ media }, { untrusted: false })}\n${media.length === 1 ? "The file is" : "The files are"} in Gituas and ready to post; nothing was published.` };
}

/** Reads a body of exactly `size` bytes, or null. */
export async function bytesOf(req: Request, size: number): Promise<Buffer | null> {
  if (!req.body) return null;
  const parts: Uint8Array[] = [];
  let got = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    if (got > size) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return got === size ? Buffer.concat(parts) : null;
}

/**
 * The bytes of one file (PUT /api/mcp/file). Returns the HTTP status. A file that is not a picture or video is dropped and still answered 200, because
 * any other status ends the upload with no reason for the person, while the second call can say what was wrong.
 * ponytail: a stored file whose second call never comes stays in storage; the day's upload count bounds it.
 */
export async function receiveChatFile(req: Request, token: string | null): Promise<number> {
  const seen = await peekLink(token, "chatfile");
  if (!seen.ok) return 403;
  const { size, sha } = seen.link.payload as { size: number; sha?: string };
  const said = req.headers.get("content-length");
  if (said !== null && Number(said) !== size) return 400;
  // One write: the address is spent before the body is read.
  if (!(await consumeLink(token, "chatfile")).ok) return 403;
  const keep = (payload: Record<string, string | number>) => db.mcpLink.update({ where: { id: seen.link.id }, data: { payload } });
  const body = await bytesOf(req, size);
  if (!body) return 400;
  try {
    if (sha && createHash("sha256").update(body).digest("base64url") !== sha) throw new FileProblem("The file arrived damaged.");
    const ready = await readyFile(body);
    const key = withRandomSuffix(`merchant/${seen.link.tenantId}/mcp/${ready.kind}.${ready.ext}`);
    await put(key, ready.body, { contentType: ready.type });
    await keep({ size, pathname: key, kind: ready.kind });
  } catch (e) {
    await keep({ size, why: plainReason(e) });
  }
  return 200;
}

/** The address a file link opens (links.ts builds it). */
export const CHAT_FILE_PATH = "/api/mcp/file";
export const chatFileHost = new URL(SITE_ORIGIN).host;
