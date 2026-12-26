import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Every limit a Telegram description or argument names over /mcp is the number the code enforces: the sentence is built here from the constant, and
// where the argument schema holds the limit it is tried at the edge. A directory reviewer compares the two.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({ db: {} }));

// The owner alert tools are listed only when the switch was on at start; their link's lifetime is pinned too.
const before = vi.hoisted(() => {
  const was = process.env.TELEGRAM_OWNER_ALERTS;
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  return was;
});
afterAll(() => {
  if (before === undefined) delete process.env.TELEGRAM_OWNER_ALERTS;
  else process.env.TELEGRAM_OWNER_ALERTS = before;
});

import { MODEL_ITEMS_MAX } from "@/lib/chat/tools/reads-shared";
import { FILE_READS_PER_DAY } from "@/lib/mcp/tools/message-file";
import { telegramTools } from "@/lib/mcp/tools/telegram";
import { OWNER_TEXT_ONLY, TOOL_TEXT } from "@/lib/mcp/tools/text";
import { whenToLocal } from "@/lib/mcp/tools/writes";
import { BOT_REST_MS } from "@/lib/shop/pause";
import { MAX_QUICK_REPLIES, MAX_QUICK_REPLY_TITLE } from "@/lib/shop/quick-replies";
import { TG_POLL_EXPLANATION_MAX, TG_POLL_OPTION_MAX, TG_POLL_QUESTION_MAX } from "@/lib/telegram/api-more";
import { LINK_MINUTES } from "@/lib/telegram/owner-link";
import { TG_WELCOME_MAX } from "@/lib/telegram/profile";
import {
  MAX_TG_CHANNELS,
  TG_ALBUM_MAX,
  TG_ALBUM_MIN,
  TG_CAPTION_MAX,
  TG_COMMANDS_MAX,
  TG_DESC_MAX,
  TG_FILE_UPLOAD_MAX,
  TG_NAME_MAX,
  TG_PHOTO_UPLOAD_MAX,
  TG_SHORT_MAX,
  TG_TEXT_MAX,
} from "@/lib/telegram/rules";

const MB = 1024 * 1024;
const REST = BOT_REST_MS / 60_000;

const tool = (name: string) => telegramTools.find((t) => t.name === name)!;
const desc = (name: string): string => tool(name).description;
const arg = (name: string, key: string): string => tool(name).inputSchema[key].description ?? "";
const takes = (name: string, args: Record<string, unknown>): boolean => z.object(tool(name).inputSchema).safeParse(args).success;
const long = (n: number): string => "a".repeat(n);

describe("the limits the Telegram descriptions name", () => {
  it("texts and captions", () => {
    expect(arg("send_telegram_message", "text")).toContain(`up to ${TG_TEXT_MAX} characters`);
    for (const n of ["post_telegram", "schedule_telegram_post", "edit_telegram_post"]) expect(arg(n, "text"), n).toContain(`Up to ${TG_TEXT_MAX} characters, ${TG_CAPTION_MAX} as a caption`);
    expect(desc("post_telegram")).toContain(`up to ${TG_TEXT_MAX} characters, or ${TG_CAPTION_MAX} as a caption`);
    expect(desc("edit_telegram_post")).toContain(`a caption is up to ${TG_CAPTION_MAX} characters`);
    expect(arg("send_telegram_media", "caption")).toContain(`up to ${TG_CAPTION_MAX} characters`);

    const chat = { chat_id: "5" };
    expect(takes("send_telegram_message", { ...chat, text: long(TG_TEXT_MAX) })).toBe(true);
    expect(takes("send_telegram_message", { ...chat, text: long(TG_TEXT_MAX + 1) })).toBe(false);
    expect(takes("send_telegram_media", { ...chat, media: "m1", kind: "image", caption: long(TG_CAPTION_MAX) })).toBe(true);
    expect(takes("send_telegram_media", { ...chat, media: "m1", kind: "image", caption: long(TG_CAPTION_MAX + 1) })).toBe(false);
  });

  it("the welcome message, over /mcp its own wording and not the message limit", () => {
    for (const s of [desc("set_telegram_welcome"), arg("set_telegram_welcome", "text")]) {
      expect(s).toContain(`up to ${TG_WELCOME_MAX} characters`);
      expect(s).toContain("An empty text clears it");
      expect(s).not.toContain(String(TG_TEXT_MAX));
    }
    expect(takes("set_telegram_welcome", { text: long(TG_WELCOME_MAX) })).toBe(true);
    expect(takes("set_telegram_welcome", { text: long(TG_WELCOME_MAX + 1) })).toBe(false);
    expect(takes("set_telegram_welcome", { text: "" })).toBe(true);
  });

  it("buttons, files, albums and channels", () => {
    expect(desc("send_telegram_message")).toContain(`up to ${MAX_QUICK_REPLIES} buttons`);
    expect(arg("send_telegram_message", "quick_replies")).toContain(`up to ${MAX_QUICK_REPLIES}, each up to ${MAX_QUICK_REPLY_TITLE} characters`);
    const send = { chat_id: "5", text: "hi" };
    expect(takes("send_telegram_message", { ...send, quick_replies: Array(MAX_QUICK_REPLIES).fill(long(MAX_QUICK_REPLY_TITLE)) })).toBe(true);
    expect(takes("send_telegram_message", { ...send, quick_replies: Array(MAX_QUICK_REPLIES + 1).fill("a") })).toBe(false);
    expect(takes("send_telegram_message", { ...send, quick_replies: [long(MAX_QUICK_REPLY_TITLE + 1)] })).toBe(false);

    expect(desc("send_telegram_media")).toContain(`up to ${TG_PHOTO_UPLOAD_MAX / MB} MB`);
    expect(desc("send_telegram_media")).toContain(`files up to ${TG_FILE_UPLOAD_MAX / MB} MB`);
    expect(desc("post_telegram")).toContain(`an album of ${TG_ALBUM_MIN} to ${TG_ALBUM_MAX} files`);
    expect(desc("add_telegram_channel")).toContain(`At most ${MAX_TG_CHANNELS} channels`);
  });

  it("polls", () => {
    const d = desc("send_telegram_poll");
    expect(d).toContain(`a question of up to ${TG_POLL_QUESTION_MAX} characters and 2 to 12 answers of up to ${TG_POLL_OPTION_MAX}`);
    expect(arg("send_telegram_poll", "question")).toContain(`up to ${TG_POLL_QUESTION_MAX} characters`);
    expect(arg("send_telegram_poll", "options")).toContain(`2 to 12, each up to ${TG_POLL_OPTION_MAX} characters`);
    expect(arg("send_telegram_poll", "explanation")).toContain(`up to ${TG_POLL_EXPLANATION_MAX} characters`);

    const poll = { channel: "c1", question: long(TG_POLL_QUESTION_MAX), options: Array(12).fill(long(TG_POLL_OPTION_MAX)), explanation: long(TG_POLL_EXPLANATION_MAX) };
    expect(takes("send_telegram_poll", poll)).toBe(true);
    expect(takes("send_telegram_poll", { ...poll, question: long(TG_POLL_QUESTION_MAX + 1) })).toBe(false);
    expect(takes("send_telegram_poll", { ...poll, options: ["a", long(TG_POLL_OPTION_MAX + 1)] })).toBe(false);
    expect(takes("send_telegram_poll", { ...poll, options: ["a"] })).toBe(false);
    expect(takes("send_telegram_poll", { ...poll, options: Array(13).fill("a") })).toBe(false);
    expect(takes("send_telegram_poll", { ...poll, explanation: long(TG_POLL_EXPLANATION_MAX + 1) })).toBe(false);
  });

  it("the profile and the command menu", () => {
    expect(arg("set_telegram_profile", "name")).toContain(`up to ${TG_NAME_MAX} characters`);
    expect(arg("set_telegram_profile", "short")).toContain(`up to ${TG_SHORT_MAX} characters`);
    expect(arg("set_telegram_profile", "description")).toContain(`up to ${TG_DESC_MAX} characters`);
    expect(desc("set_telegram_commands")).toContain(`up to ${TG_COMMANDS_MAX} commands`);
    expect(arg("set_telegram_commands", "commands")).toContain(`up to ${TG_COMMANDS_MAX},`);
    for (const [key, max] of [["name", TG_NAME_MAX], ["short", TG_SHORT_MAX], ["description", TG_DESC_MAX]] as const) {
      expect(takes("set_telegram_profile", { [key]: long(max) }), key).toBe(true);
      expect(takes("set_telegram_profile", { [key]: long(max + 1) }), key).toBe(false);
    }
  });

  it("times: the rest, the schedule, the chats' days and lengths, the links", () => {
    for (const n of ["send_telegram_message", "send_telegram_media", "send_telegram_location"]) expect(desc(n), n).toContain(`rest ${REST} minutes in that chat`);
    expect(desc("set_telegram_chat_bot")).toContain(`quiet for ${REST} minutes`);

    // The window /mcp enforces is narrower than the chat tool's own, so it is the one named.
    expect(desc("schedule_telegram_post")).toContain("10 minutes to 30 days ahead");
    const now = Date.UTC(2026, 0, 1);
    const at = (ms: number) => whenToLocal(new Date(now + ms).toISOString(), now).ok;
    const minute = 60_000;
    const day = 24 * 60 * minute;
    expect([at(9 * minute), at(11 * minute), at(30 * day - minute), at(30 * day + minute)]).toEqual([false, true, true, false]);

    const reads = readFileSync("src/lib/chat/tools/more-tg-read.ts", "utf8");
    expect(reads).toContain("const SINCE_DAYS = 30;");
    for (const n of ["list_telegram_chats", "get_telegram_chat", "get_telegram_links"]) expect(desc(n), n).toContain("last 30 days");
    expect(desc("get_telegram_chat")).toContain("limit: 1 to 50, default 30");
    expect(reads).toContain("const limit = args.limit ?? 30;");
    expect(takes("get_telegram_chat", { chat_id: "5", limit: 50 })).toBe(true);
    expect(takes("get_telegram_chat", { chat_id: "5", limit: 51 })).toBe(false);
    expect(desc("get_telegram_links")).toContain(`(${MODEL_ITEMS_MAX} at most)`);
    expect(desc("get_telegram_owner_link")).toContain(`for ${LINK_MINUTES} minutes`);
  });

  it("a customer's file: the day's count of message-file.ts", () => {
    expect(TOOL_TEXT.read_message_file).toContain(`at most ${FILE_READS_PER_DAY} such files a day`);
  });
});

describe("what the descriptions say a send or a post does", () => {
  it("says which calls use the plan's counts, and that added links and numbers are removed", () => {
    for (const n of ["send_telegram_message", "send_telegram_media", "send_telegram_location", "react_telegram_message"]) expect(desc(n), n).toContain("Counts as one message of the plan.");
    for (const n of ["post_telegram", "schedule_telegram_post", "send_telegram_poll"]) expect(desc(n), n).toContain("monthly post allowance.");
    for (const n of ["send_telegram_message", "send_telegram_media", "send_telegram_location", "post_telegram", "schedule_telegram_post", "edit_telegram_post", "send_telegram_poll", "set_telegram_profile", "set_telegram_welcome"]) {
      expect(desc(n), n).toContain(OWNER_TEXT_ONLY);
    }
  });

  it("words the channel argument as required where it is", () => {
    for (const n of ["send_telegram_poll", "remove_telegram_channel", "set_telegram_channel_autopost"]) {
      expect(takes(n, { question: "q", options: ["a", "b"], on: true }), n).toBe(false);
      expect(arg(n, "channel"), n).toBe("The channel id as the channel list holds it.");
    }
  });
});
