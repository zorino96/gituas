// Telegram Business mode, what the owner needs to see and one write: the connection state (read by the Telegram page card and the chat) and a story.
// Behind TELEGRAM_ENABLED (per workspace) AND TELEGRAM_BUSINESS. Never throws, never returns or logs the bot token; the connection id Telegram
// uses is internal and is not given out (a row's own id is).
import { db } from "@/lib/db";
import { tgErrorText } from "./api";
import { tgUpload } from "./api-upload";
import { tgTokenFor } from "./account";
import { businessEnabled } from "./business-send";
import { BUSINESS_RIGHT_KEYS, type BusinessRightKey } from "./business-rights";
import { telegramEnabledFor } from "./flag";

/** Stories stay up for 6, 12, 24 or 48 hours (the only values Telegram takes). */
export const STORY_PERIODS = [21600, 43200, 86400, 172800] as const;
export type StoryPeriod = (typeof STORY_PERIODS)[number];
export const STORY_CAPTION_MAX = 2048;
export const STORY_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const STORY_VIDEO_MAX_BYTES = 30 * 1024 * 1024;

export type BusinessConnectionView = {
  id: string;
  /** Telegram's own on/off for the chatbot (Settings, Business, Chatbots). */
  enabled: boolean;
  canReply: boolean;
  canStories: boolean;
  /** The rights that are on, from BUSINESS_RIGHT_KEYS. */
  rights: BusinessRightKey[];
  since: string;
};

export type BusinessState =
  | {
      ok: true;
      botUsername: string | null;
      automationOn: boolean;
      connections: BusinessConnectionView[];
      /** True when the bot answers business chats right now: automation on and at least one enabled connection that may reply. */
      answering: boolean;
      canStories: boolean;
    }
  | { ok: false; reason: "off" | "no_store" | "no_bot" | "error" };

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);

/** True when both switches are on for this workspace. */
export const businessOn = (tenantId: string): boolean => businessEnabled() && telegramEnabledFor(tenantId);

export function viewOf(row: { id: string; canReply: boolean; rights: unknown; isEnabled: boolean; createdAt: Date }): BusinessConnectionView {
  const r = rec(row.rights);
  const rights = BUSINESS_RIGHT_KEYS.filter((k) => (k === "can_reply" ? row.canReply || r?.can_reply === true : r?.[k] === true));
  return { id: row.id, enabled: row.isEnabled, canReply: row.canReply, canStories: r?.can_manage_stories === true, rights, since: row.createdAt.toISOString() };
}

export async function businessState(tenantId: string): Promise<BusinessState> {
  if (!businessOn(tenantId)) return { ok: false, reason: "off" };
  try {
    const sel = { id: true, tgBotId: true, tgBotUsername: true, automationEnabled: true } as const;
    const store =
      (await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: sel })) ??
      (await db.store.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: sel }));
    if (!store) return { ok: false, reason: "no_store" };
    if (!store.tgBotId) return { ok: false, reason: "no_bot" };
    const rows = await db.telegramBusinessConnection.findMany({
      where: { storeId: store.id },
      select: { id: true, canReply: true, rights: true, isEnabled: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 5,
    });
    const connections = rows.map(viewOf);
    return {
      ok: true,
      botUsername: store.tgBotUsername,
      automationOn: store.automationEnabled,
      connections,
      answering: store.automationEnabled && connections.some((c) => c.enabled && c.canReply),
      canStories: connections.some((c) => c.enabled && c.canStories),
    };
  } catch {
    // The table is not applied yet, or the database is down: the card says so instead of breaking the page.
    return { ok: false, reason: "error" };
  }
}

export type StoryInput = { url: string; kind: "photo" | "video"; period?: StoryPeriod; caption?: string };
export type StoryResult =
  | { ok: true }
  | { ok: false; code: "off" | "no_bot" | "no_right" | "bad_file" | "too_big" | "telegram"; message: string };

const bad = (code: Extract<StoryResult, { ok: false }>["code"], message: string): StoryResult => ({ ok: false, code, message });

/** Reads the file from our own storage with a size cap (the body is cut off at the cap, never buffered whole beyond it). */
async function download(url: string, cap: number): Promise<{ bytes: Uint8Array; mime: string } | "too_big" | null> {
  if (!/^https:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok || !res.body) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > cap) return "too_big";
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel().catch(() => undefined);
        return "too_big";
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return { bytes, mime: res.headers.get("content-type")?.split(";")[0]?.trim() || (url.match(/\.(mp4|mov)(\?|$)/i) ? "video/mp4" : "image/jpeg") };
  } catch {
    return null;
  }
}

/** Posts a story through the owner's Business connection that has the stories right. The file is uploaded (Telegram takes no link for a story). */
export async function postBusinessStory(tenantId: string, input: StoryInput): Promise<StoryResult> {
  if (!businessOn(tenantId)) return bad("off", "Telegram Business is not available for this workspace.");
  const period = input.period ?? 86400;
  if (!STORY_PERIODS.includes(period)) return bad("bad_file", "A story stays 6, 12, 24 or 48 hours.");
  const caption = (input.caption ?? "").trim();
  if (Array.from(caption).length > STORY_CAPTION_MAX) return bad("bad_file", `The story text is longer than ${STORY_CAPTION_MAX} characters.`);
  try {
    const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true, tenantId: true, tgBotId: true } });
    if (!store) return bad("no_bot", "No Telegram bot is connected.");
    const open = await db.telegramBusinessConnection.findMany({ where: { storeId: store.id, isEnabled: true }, orderBy: { updatedAt: "desc" }, select: { connectionId: true, rights: true } });
    const withRight = open.find((c) => rec(c.rights)?.can_manage_stories === true);
    if (!withRight) return bad("no_right", "The Business connection does not allow the bot to post stories.");
    const token = await tgTokenFor(store);
    if (!token) return bad("no_bot", "The bot token is not available.");
    const file = await download(input.url, input.kind === "photo" ? STORY_PHOTO_MAX_BYTES : STORY_VIDEO_MAX_BYTES);
    if (file === "too_big") return bad("too_big", input.kind === "photo" ? "A story picture can be 10 MB at most." : "A story video is too big.");
    if (!file) return bad("bad_file", "The file could not be read.");
    const content = input.kind === "photo" ? { type: "photo", photo: "attach://story" } : { type: "video", video: "attach://story" };
    const r = await tgUpload<unknown>(
      token,
      "postStory",
      { business_connection_id: withRight.connectionId, content: JSON.stringify(content), active_period: period, ...(caption ? { caption } : {}) },
      { field: "story", bytes: file.bytes, filename: input.kind === "photo" ? "story.jpg" : "story.mp4", mime: file.mime, size: file.bytes.byteLength },
    );
    return r.ok ? { ok: true } : bad("telegram", tgErrorText(r, token));
  } catch {
    return bad("telegram", "Telegram did not answer.");
  }
}
