// add_chat_files: ChatGPT hands over a picture or a video from its own conversation (attached by the person, or made there) and gets media ids
// back, so nobody leaves the chat for an upload link. ChatGPT alone can do this: a tool that names a file argument in
// _meta["openai/fileParams"] receives { download_url, file_id, mime_type?, file_name? }, and the four properties must be declared exactly so
// (https://developers.openai.com/plugins/reference, "Define file inputs"). Other apps are not shown the tool (server.ts) and keep get_upload_link.
//
// download_url comes from the caller, so it is fetched with the guarded reader of src/lib/web/read-page.ts (public addresses only, checked again
// when the socket opens, every redirect hop included). What the file is, is read from its bytes; the name and type that came with it are not trusted.
import sharp from "sharp";
import { z } from "zod";
import { wrapForModel } from "@/lib/chat/wrap";
import { db } from "@/lib/db";
import type { McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import { del, put, withRandomSuffix } from "@/lib/storage";
import { takeUploadSpace, uploadRuleFor } from "@/lib/upload-rules";
import { DAY_FULL, MONTH_FULL, uploadRefusal } from "@/lib/upload-words";
import { checkUrl, nodeTransport, type Transport } from "@/lib/web/read-page";
import { can } from "@/lib/workspace/roles";

/** As many as one carousel holds. */
export const MAX_CHAT_FILES = 10;
/** The file passes through our memory here (an upload link goes straight to storage), so a very large video still takes the link. */
export const MAX_CHAT_FILE_BYTES = 100 * 1024 * 1024;
const TOTAL_MS = 50_000;
const HOPS = 4;
const USE_LINK = "get_upload_link gives a personal link that takes larger files.";

export interface ChatFileDeps {
  transport: Transport;
  now: () => number;
}

/** A reason the person may read. */
export class FileProblem extends Error {}

type Sort = { kind: "image" | "video"; type: string; ext: string };

/** What the bytes are, or null when it is none of the types a post can use. */
export function sortOf(b: Buffer): Sort | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", type: "image/jpeg", ext: "jpg" };
  if (b.readUInt32BE(0) === 0x89504e47) return { kind: "image", type: "image/png", ext: "png" };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return { kind: "image", type: "image/webp", ext: "webp" };
  if (b.toString("latin1", 4, 8) === "ftyp") {
    const brand = b.toString("latin1", 8, 12);
    if (brand === "qt  ") return { kind: "video", type: "video/quicktime", ext: "mov" };
    if (/^(isom|iso\d|mp4\d|avc1|M4V |MSNV|dash|3gp\d)$/.test(brand)) return { kind: "video", type: "video/mp4", ext: "mp4" };
  }
  return null;
}

export async function download(raw: string, deps: ChatFileDeps, deadline: number, notOpen = "The chat's file address did not open; it may have expired. Attaching the file again gives a new one."): Promise<Buffer> {
  let url = checkUrl(raw);
  for (let hop = 0; hop <= HOPS; hop++) {
    if (url.protocol !== "https:") throw new FileProblem("The file address is not https.");
    const left = deadline - deps.now();
    if (left <= 0) throw new FileProblem(`The file took too long to arrive. ${USE_LINK}`);
    const r = await deps.transport(url, { timeoutMs: left, maxBytes: MAX_CHAT_FILE_BYTES });
    const to = r.headers.location;
    if (r.status >= 300 && r.status < 400 && typeof to === "string") {
      url = checkUrl(to, url);
      continue;
    }
    if (r.status !== 200) throw new FileProblem(notOpen);
    if (r.cut) throw new FileProblem(`The file is too large for this tool. ${USE_LINK}`);
    return r.body;
  }
  throw new FileProblem("The file address redirects too many times.");
}

/**
 * Whether an MP4/MOV file is whole: its top-level boxes (ftyp, moov, mdat, ...) end exactly at the end of the file. A body cut on the way
 * (the proxy once kept only the first 10 MB) still starts like a video and plays its first seconds, but its last box runs past the end.
 */
export function boxesWhole(b: Buffer): boolean {
  let at = 0;
  while (at < b.length) {
    if (b.length - at < 8) return false;
    let size = b.readUInt32BE(at);
    if (size === 1) {
      if (b.length - at < 16) return false;
      size = Number(b.readBigUInt64BE(at + 8));
    } else if (size === 0) {
      return true; // the last box runs to the end of the file by definition
    }
    if (size < 8 || at + size > b.length) return false;
    at += size;
  }
  return at === b.length;
}

/** A picture or video as it is stored: JPEG for every picture (Instagram and TikTok take nothing else), a video as it came. */
export async function readyFile(body: Buffer): Promise<Sort & { body: Buffer }> {
  const sort = sortOf(body);
  if (!sort) throw new FileProblem("The file is not a JPEG, PNG or WebP picture or an MP4 or MOV video.");
  if (sort.kind === "video" && !boxesWhole(body)) throw new FileProblem("The video arrived cut short. Send it again, or use get_upload_link for a large video.");
  if (sort.kind === "video") return { ...sort, body };
  if (sort.ext === "jpg") {
    // A JPEG is kept as it came, so it is read to its end once: a cut one would post with its lower part grey.
    try {
      await sharp(body, { failOn: "truncated" }).stats();
    } catch {
      throw new FileProblem("The picture arrived cut short. Send it again.");
    }
    return { ...sort, body };
  }
  // A see-through picture gets a white ground instead of a black one.
  return { kind: "image", type: "image/jpeg", ext: "jpg", body: await sharp(body).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer() };
}

const PLAIN: Record<string, string> = {
  [DAY_FULL]: "The workspace reached its number of uploads for today.",
  [MONTH_FULL]: uploadRefusal(MONTH_FULL, "en"),
  "Not allowed": "This workspace role may not use this tool.",
};

/** The sentence for the person; an unexpected error is logged in a few words, never with an address (it opens the person's file). */
export function plainReason(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (e instanceof FileProblem) return m;
  if (!PLAIN[m]) console.warn(`mcp add_chat_files: ${m.slice(0, 60).replace(/https?:\S+/g, "(address)")}`);
  return PLAIN[m] ?? "The file could not be copied.";
}

/** What a call without a usable file gets back: the one retry, then the link. No address in it. */
export const NO_FILE_SENTENCE =
  "No file reached this tool. Call add_chat_files again with the same picture or video of this conversation (ChatGPT supplies the file; do not type an address). If it fails a second time, call get_upload_link.";

/**
 * The files argument as a list. The declared argument is a list of file objects, but a single file object or a bare address is taken as a
 * list of one, so a model that sends one file in the wrong shape still stores it. Anything else is an empty list.
 */
export function asFileList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return v.trim() ? [{ download_url: v.trim(), file_id: "chat-file" }] : [];
  return v && typeof v === "object" ? [v] : [];
}

const fileShape = z.object({
  download_url: z.string().max(8000).describe("The temporary address of the file, as the app supplies it."),
  file_id: z.string().max(300).describe("The app's own id of the file."),
  mime_type: z.string().max(200).optional().describe("The file's type, when the app knows it."),
  file_name: z.string().max(1000).optional().describe("The file's name, when the app knows it."),
});

export function chatFilesTool(deps: ChatFileDeps = { transport: nodeTransport, now: Date.now }): McpToolDef {
  return {
    name: "add_chat_files",
    title: "Add files from the chat",
    description:
      "The way a picture or video of the current ChatGPT conversation, attached by the user or generated in it, reaches Gituas. " +
      "Copies pictures and videos of the current conversation (attached to it or generated in it) into this Gituas workspace and returns a media id for each, in the same order. " +
      "Media ids are the values the media_id, media_ids and other file arguments take. files: 1 to 10 files; JPEG, PNG or WebP pictures (stored as JPEG, which every platform accepts) and MP4 or MOV videos up to 100 MB (40 MB on the Free plan). " +
      "Nothing is published. Each file counts as one upload of the workspace's day.",
    scope: "post",
    // .catch([]): the protocol layer checks the arguments BEFORE run(), and would answer a missing, empty or mis-shaped files with its own error text; here such a value
    // reaches run() as an empty list, so the one retry sentence is what the model reads. The declared schema (the JSON the app lists) is unchanged.
    inputSchema: { files: z.array(fileShape).min(1).max(MAX_CHAT_FILES).catch([]).describe("The file object ChatGPT supplies for each picture or video of the conversation, in the order they should appear.") },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    meta: { "openai/fileParams": ["files"] },
    async run(args, c): Promise<McpToolResult> {
      const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });
      if (!can(c.auth.role, "publish")) return refuse("This workspace role may not use this tool.");
      const list = asFileList(args.files);
      if (list.length > MAX_CHAT_FILES) return refuse("files must hold 1 to 10 files of this conversation.");
      const parsed = z.array(fileShape).min(1).max(MAX_CHAT_FILES).safeParse(list);
      if (!parsed.success) return refuse(NO_FILE_SENTENCE);
      const ws = { id: c.auth.tenantId, kind: "MERCHANT", role: c.auth.role };
      const deadline = deps.now() + TOTAL_MS;
      const media: { id: string; kind: string }[] = [];
      for (const [i, file] of parsed.data.entries()) {
        try {
          const { body, ...sort } = await readyFile(await download(file.download_url, deps, deadline));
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
          const why = plainReason(e);
          const done = media.length ? ` The ${media.length} before it were stored: ${JSON.stringify(media)}.` : "";
          return refuse(`File ${i + 1} of ${parsed.data.length} was not stored. ${why}${done}`);
        }
      }
      return { text: `${wrapForModel({ media }, { untrusted: false })}\n${media.length === 1 ? "The file is" : "The files are"} in Gituas and ready to post; nothing was published.` };
    },
  };
}

/** The tools only ChatGPT is shown. They are not part of the public list of tools (catalog.ts). */
export const openAiTools: McpToolDef[] = [chatFilesTool()];
