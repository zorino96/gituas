// The /mcp face of the Telegram tools (TP33). The tools themselves are the chat tools of src/lib/chat/tools/more-tg-*.ts: ONE definition that the in-app
// chat and /mcp both use, so the name, the arguments and the result are the chat's. The description and the argument wording are /mcp's own (facts only).
//
// This list is NOT part of `mcpTools` (index.ts): that array feeds the public tool catalog, the tool count on the public site, the discovery card, the
// directory listing and the pinned counts. server.ts `offered()` adds `telegramTools` only to a workspace that has Telegram on, so with the switch off
// `tools/list` is byte-identical to before. A call that still arrives (a client with an old list) gets the "coming soon" answer below.
//
// A write runs through the very same `perform` of writes.ts (loaded on first use): scope and role, the day's counters, request_id replay, the removal
// of links, phone numbers and @handles the owner never typed, the audit row. delete_telegram_post and block_telegram_user need the confirm_token second
// step (the chat tool's own requireConfirm). Not here, on purpose: send_telegram_voice (no voice on /mcp), disconnect_telegram (stays in the app), and any
// tool that takes a bot token (a token is only ever pasted on the Telegram page of the app).
import { z } from "zod";
import { TELEGRAM_CHAT_TOOLS } from "@/lib/chat/tools/more-tg-index";
import { isWriteTool, type ChatTool, type ReadTool, type WriteTool } from "@/lib/chat/types";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { withReadFence } from "@/lib/mcp/tools/read-fence";
import { READ_LIVE, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import { OWNER_TEXT_ONLY, REQUEST_ID_TEXT } from "@/lib/mcp/tools/text";
import type { McpToolCtx, McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import type { Spec } from "@/lib/mcp/tools/writes";
import { telegramEnabledFor } from "@/lib/telegram/flag";

const w = mcpWords("en");

/** Reaches a buyer or the public at once, or cannot be undone through this connector. */
const SEND = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** Replaces what the bot or the shop has now. */
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;
/** Adds something and overwrites nothing. */
const SETTING = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

// What a send or a post uses of the plan, said without a price (ChatGPT's directory allows none).
const ONE_MESSAGE = "Counts as one message of the plan.";
const POST_COUNTS = "Counts against the workspace's monthly post allowance.";

type Hints = McpToolDef["annotations"];
type Kind = Spec["kind"];

/** Reads that never leave Gituas do not use the Free plan's daily platform reads (read-fence.ts LOCAL_READS lists the same names). */
interface ReadDef {
  name: string;
  title: string;
  description: string;
}
interface WriteDef {
  name: string;
  title: string;
  description: string;
  scope: "post" | "message";
  kind: Kind;
  annotations: Hints;
}

const READS: ReadDef[] = [
  { name: "telegram_status", title: "Telegram bot status", description: "Returns whether the shop's Telegram bot is connected: its username and link, the health of its token and webhook, the connected channels and groups and whether the bot may post in each, whether order notices are on, whether a custom welcome message is set, what is missing and the next step. A bot token is never returned." },
  { name: "get_telegram_guide", title: "Telegram setup guide", description: "Returns the steps to create a Telegram bot in BotFather, connect it on the Telegram page of the Gituas app, name it, share its link and add a channel. The bot token is only entered on that page." },
  { name: "list_telegram_chats", title: "List Telegram chats", description: "Lists the Telegram chats of the shop's bot that had a message in the last 30 days, newest first, with the buyer's name, the last message, whether the chat waits for the owner and whether the bot answers in it." },
  { name: "get_telegram_chat", title: "Read one Telegram chat", description: "Returns the latest messages of one Telegram chat from the last 30 days, with the ids of the buyer's messages and the marks of their files. limit: 1 to 50, default 30." },
  { name: "list_telegram_channels", title: "List Telegram channels", description: "Lists the Telegram channels and groups the shop's bot can post to, with their ids, names and whether automatic posting is on." },
  { name: "get_telegram_channel_stats", title: "Telegram channel statistics", description: "Returns the member count of a Telegram channel and the shop's own post counts for it." },
  { name: "list_telegram_posts", title: "List Telegram posts", description: "Lists the posts the shop's bot published to its Telegram channels, newest first, with their ids, channel and first words." },
  { name: "get_telegram_profile", title: "Telegram bot profile", description: "Returns the bot's public profile as Telegram holds it: name, short text and description per language, the command menu and the menu button." },
  { name: "get_telegram_links", title: "Telegram bot links", description: "Returns the bot's t.me link, a link for each of the newest active products (25 at most) that opens the bot on that product, and how many times Start was pressed through links with a start parameter in the last 30 days, in total and per listed product." },
  { name: "list_telegram_scheduled", title: "List scheduled Telegram posts", description: "Lists the Telegram posts waiting in Gituas's own queue, with their time and channel." },
];

const WRITES: WriteDef[] = [
  { name: "send_telegram_message", title: "Send a Telegram message", description: `Sends one text message from the shop's bot to one Telegram buyer who wrote to the bot first, with up to 13 buttons. The automatic replies rest 30 minutes in that chat unless keep_bot is true. It cannot be unsent. ${OWNER_TEXT_ONLY} ${ONE_MESSAGE}`, scope: "message", kind: "message", annotations: SEND },
  { name: "send_telegram_media", title: "Send a Telegram picture, video or file", description: `Sends one picture, video or file with an optional caption from the shop's bot to one Telegram buyer who wrote first. Pictures are JPEG, PNG or WebP up to 10 MB; videos MP4 or MOV and files up to 50 MB. Afterwards the automatic replies rest 30 minutes in that chat. It cannot be unsent. ${OWNER_TEXT_ONLY} ${ONE_MESSAGE}`, scope: "message", kind: "message", annotations: SEND },
  { name: "send_telegram_location", title: "Send a map location on Telegram", description: `Sends a map pin to one Telegram buyer who wrote first: the shop's saved location, or the latitude and longitude given with an optional title and address. Afterwards the automatic replies rest 30 minutes in that chat. It cannot be unsent. ${OWNER_TEXT_ONLY} ${ONE_MESSAGE}`, scope: "message", kind: "message", annotations: SEND },
  { name: "react_telegram_message", title: "React to a Telegram message", description: `Reacts with one of Telegram's reaction emojis to a buyer's message; without an emoji the reaction is removed. A reaction leaves the automatic replies running. ${ONE_MESSAGE}`, scope: "message", kind: "message", annotations: SEND },
  { name: "send_telegram_typing", title: "Show typing to a Telegram buyer", description: "Shows the typing indicator to one Telegram buyer for about five seconds. Nothing is sent and the automatic replies are not stopped.", scope: "message", kind: "change", annotations: SETTING },
  { name: "set_telegram_chat_bot", title: "Set the bot in one Telegram chat", description: "Sets the automatic replies in one Telegram chat: on, rest (quiet for 30 minutes, then back) or off. With on, or when a rest ends, a message of the buyer that was left waiting may be answered automatically, and that answer cannot be unsent. It does not change the shop's automatic replies as a whole.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "block_telegram_user", title: "Block or unblock a Telegram buyer", description: "Blocks or unblocks one Telegram buyer in the shop's own list: the bot never answers a blocked person and the shop's sends to them are refused. Telegram has no block for a bot, so it applies inside Gituas only. Two steps: the first call returns a confirm_token and blocks nothing; the second call with the same arguments and that token blocks.", scope: "message", kind: "change", annotations: SEND },
  { name: "post_telegram", title: "Post to a Telegram channel", description: `Publishes a post to one or more Telegram channels: text, one picture or video, or an album of 2 to 10 files, with optional silent, protect, pin and link preview settings. The text is up to 4096 characters, or 1024 as a caption. It is public at once. ${OWNER_TEXT_ONLY} ${POST_COUNTS}`, scope: "post", kind: "post", annotations: SEND },
  { name: "schedule_telegram_post", title: "Schedule a Telegram post", description: `Queues a Telegram channel post for a later time on the workspace's clock, 10 minutes to 30 days ahead, with the same text, files and settings as an immediate post. It publishes by itself at that time; a scheduled post can be cancelled in the Gituas app. ${OWNER_TEXT_ONLY} ${POST_COUNTS}`, scope: "post", kind: "post", annotations: SEND },
  { name: "edit_telegram_post", title: "Edit a Telegram post", description: `Replaces the text or caption of a post the bot published to a channel; a caption is up to 1024 characters. ${OWNER_TEXT_ONLY} Two steps: the first call returns a confirm_token and changes nothing; the second call with the same arguments and that token edits.`, scope: "post", kind: "change", annotations: CHANGE },
  { name: "delete_telegram_post", title: "Delete a Telegram post", description: "Deletes a post the bot published to a channel; an album is deleted as a whole. It cannot be undone. Two steps: the first call returns a confirm_token and deletes nothing; the second call with the same arguments and that token deletes.", scope: "post", kind: "change", annotations: SEND },
  { name: "pin_telegram_post", title: "Pin a Telegram post", description: "Pins a post of the bot in its channel, with or without a notification.", scope: "post", kind: "change", annotations: CHANGE },
  { name: "unpin_telegram_post", title: "Unpin a Telegram post", description: "Removes the pin from a post of the bot in its channel.", scope: "post", kind: "change", annotations: CHANGE },
  { name: "send_telegram_poll", title: "Send a poll to a Telegram channel", description: `Publishes a poll to a Telegram channel: a question of up to 300 characters and 2 to 12 answers of up to 100. A quiz has one right answer. A poll in a channel is anonymous. It is public at once. ${OWNER_TEXT_ONLY} ${POST_COUNTS}`, scope: "post", kind: "post", annotations: SEND },
  { name: "set_telegram_profile", title: "Set the Telegram bot profile", description: `Changes the public profile of the bot for one language: name, short text and description. Only the fields given change; an empty text clears it. The profile is public. ${OWNER_TEXT_ONLY}`, scope: "message", kind: "change", annotations: CHANGE },
  { name: "fill_telegram_profile_from_shop", title: "Fill the Telegram bot profile from the shop", description: "Fills the whole bot profile from the shop's own name and place: name, short texts and descriptions, the standard commands, the menu button and the greeting. It replaces what is there now.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_commands", title: "Set the Telegram command menu", description: `Replaces the command menu of the bot for one language with up to 100 commands; an empty list clears the menu. The bot answers /start itself and treats /products, /order, /contact and /location as a plain request. ${OWNER_TEXT_ONLY}`, scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_menu_button", title: "Set the Telegram menu button", description: "Shows the command menu as the button next to the message box of the bot's chats.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_photo", title: "Set the Telegram bot picture", description: "Changes the bot's picture from a picture in the media library, cropped to a square, or removes it. Telegram may refuse the change through its bot interface; the answer then says the picture is set in BotFather.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_welcome", title: "Set the Telegram welcome message", description: `Sets the greeting a buyer receives when they press Start in the shop's Telegram bot: plain text up to 1000 characters. An empty text clears it, and the standard greeting is used again. ${OWNER_TEXT_ONLY}`, scope: "message", kind: "change", annotations: CHANGE },
  { name: "add_telegram_channel", title: "Add a Telegram channel", description: "Adds a channel or group to the shop by its @name or its id. The bot has to be an administrator there with the right to post. At most 5 channels per shop.", scope: "message", kind: "change", annotations: SETTING },
  { name: "remove_telegram_channel", title: "Remove a Telegram channel", description: "Removes a channel from the shop's list in Gituas. The channel and its posts stay in Telegram.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_channel_autopost", title: "Switch Telegram automatic posting", description: "Switches one channel on or off for the posts of the Gituas autopilot. While on, the product posts the autopilot publishes by itself are also published to that channel; while it only prepares drafts, nothing is posted there.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "set_telegram_order_notices", title: "Switch Telegram order notices", description: "Switches the order status notices on Telegram on or off for the shop. When on, a buyer who ordered through the bot is told each time the order's status changes, once per status.", scope: "message", kind: "change", annotations: CHANGE },
  { name: "repair_telegram_webhook", title: "Repair the Telegram webhook", description: "Sets the bot's webhook again so that Telegram delivers the buyers' messages to Gituas. It changes nothing else.", scope: "message", kind: "change", annotations: SETTING },
];

// Owner alert tools (PLAN-3): in the list only while TELEGRAM_OWNER_ALERTS=1 was set at start, the same variable more-tg-index.ts reads for the chat tools
// (chatOf() throws on a missing tool, so both gates must agree). Off: READS, WRITES and the tool list are exactly what they were.
const OWNER_ALERTS = process.env.TELEGRAM_OWNER_ALERTS === "1";
const OWNER_READS: ReadDef[] = [
  { name: "get_telegram_owner_alerts", title: "Telegram owner alerts", description: "Returns whether the shop owner's own Telegram is linked to the shop's bot for alerts, since when, and which alerts are on: a message waiting for the owner, a new order, a connected account that stopped working, a plan that ends or ended. The owner's chat id is never returned." },
];
const OWNER_WRITES: WriteDef[] = [
  { name: "set_telegram_owner_alerts", title: "Switch Telegram owner alerts", description: "Switches single Telegram alerts of the shop owner on or off (needs_you, order, fault, plan), or unlinks the owner's Telegram chat so no alert is sent. At least one key is required; unlink cannot be combined with the others.", scope: "message", kind: "change", annotations: CHANGE },
];
const OWNER_LINK = {
  name: "get_telegram_owner_link",
  title: "Link the owner's Telegram for alerts",
  description: "Makes a one-time link that links the shop owner's own Telegram to the shop's bot for alerts: opened in Telegram, then Start is pressed. The link works once and for 15 minutes, a new call replaces the old link, and it is returned only in this answer.",
} as const;

/** The wording of an argument over /mcp: facts only, no other tool's name. "tool.arg" wins over "arg". */
const ARG: Record<string, string> = {
  chat_id: "The Telegram chat id of the buyer, as the chat list holds it.",
  needs_you_only: "true: only the chats that wait for the owner.",
  limit: "How many items to return.",
  part: "Which part of the setup guide to return.",
  text: "The text. Up to 4096 characters, 1024 as a caption.",
  quick_replies: "Button titles shown under the message: up to 13, each up to 20 characters.",
  "send_telegram_message.text": "The message text, up to 4096 characters.",
  "set_telegram_welcome.text": "The greeting: plain text, up to 1000 characters. An empty text clears it.",
  keep_bot: "true: the automatic replies keep working in this chat after the send.",
  media: "The id of a file in the workspace's media library.",
  kind: "image, video or document.",
  caption: "Caption, up to 1024 characters.",
  latitude: "Latitude of the pin in degrees. Left out together with longitude: the shop's saved location.",
  longitude: "Longitude of the pin in degrees.",
  title: "Title shown with the pin.",
  address: "Address shown with the pin.",
  emoji: "One of Telegram's reaction emojis. Left out: the reaction is removed.",
  message: "The id of the buyer's message to react to, as the chat holds it. Left out: the newest message.",
  mode: "on, rest (30 minutes) or off.",
  "set_telegram_menu_button.mode": "commands: the command menu.",
  action: "block (default) or unblock.",
  channel: "The channel id as the channel list holds it. Left out when the shop has only one channel.",
  channels: "Channel ids as the channel list holds them. Left out when the shop has only one channel.",
  // Here the channel is required, or leaving it out means every channel: not the sentence of the posting tools.
  "send_telegram_poll.channel": "The channel id as the channel list holds it.",
  "remove_telegram_channel.channel": "The channel id as the channel list holds it.",
  "set_telegram_channel_autopost.channel": "The channel id as the channel list holds it.",
  "get_telegram_channel_stats.channel": "The channel id as the channel list holds it. Left out: every channel.",
  "list_telegram_posts.channel": "The channel id as the channel list holds it. Left out: the posts of every channel.",
  "add_telegram_channel.channel": "The channel's @name or its id.",
  post: "The post id as the post list holds it.",
  silent: "true: no notification sound.",
  protect: "true: members cannot forward or save the post.",
  pin: "true: pin the post after it is published.",
  link_preview: "false: no link preview under a text post.",
  split_caption: "true: files go without caption and the text follows as its own message.",
  when: "The time on the workspace's clock as YYYY-MM-DDTHH:mm, for example 2026-12-25T18:00.",
  question: "The question, up to 300 characters.",
  options: "The answers: 2 to 12, each up to 100 characters.",
  anonymous: "Groups only: false shows who voted.",
  quiz: "true: a quiz with one right answer.",
  correct_option: "Quiz only: the number of the right answer, counting from 1.",
  explanation: "Quiz only: shown after the answer, up to 200 characters.",
  language: "default, ar or en: whose text to change. default is what everyone sees without a better match.",
  name: "The bot's name, up to 64 characters.",
  short: "The short text of the bot's profile page, up to 120 characters.",
  description: "The description shown before a buyer presses Start, up to 512 characters.",
  commands: "The commands: up to 100, each a lowercase name and a description.",
  remove: "true: remove the picture.",
  on: "true: on, false: off.",
  confirm_token: "Returned by the first call. Send it back with the same arguments to confirm.",
  request_id: REQUEST_ID_TEXT,
  unlink: "true: remove the owner's Telegram chat from the alerts.",
  needs_you: "true: alert when a buyer's message waits for the owner; false: no such alert.",
  order: "true: alert on a new order; false: no such alert.",
  fault: "true: alert when a connected account stops working; false: no such alert.",
  plan: "true: alert when a plan is about to end or has ended; false: no such alert.",
};

const worded = (tool: string, shape: Record<string, z.ZodType>): Record<string, z.ZodType> =>
  Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, (ARG[`${tool}.${k}`] ?? ARG[k]) ? s.describe((ARG[`${tool}.${k}`] ?? ARG[k]) as string) : s]));

const requestId = z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT);

const byName = new Map<string, ChatTool>(TELEGRAM_CHAT_TOOLS.map((t) => [t.name, t]));
const chatOf = (name: string): ChatTool => {
  const t = byName.get(name);
  if (!t) throw new Error(`mcp telegram: chat tool missing: ${name}`);
  return t;
};
const writeOf = (name: string): WriteTool => {
  const t = chatOf(name);
  if (!isWriteTool(t)) throw new Error(`mcp telegram: not a write tool: ${name}`);
  return t;
};
const shapeOfWrite = (tool: WriteTool): Record<string, z.ZodType> => (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;

/** What a stale client gets when Telegram is off for the workspace (the tools are not listed then; this is the defence in depth). */
const soon = (): McpToolResult => ({ text: w.telegram.soon, isError: true, uncounted: true });

// --- reads ------------------------------------------------------------------------------------------------------------------------------------

const readFace = (d: ReadDef): McpToolDef => {
  const tool = chatOf(d.name) as ReadTool;
  return {
    name: d.name,
    title: d.title,
    description: d.description,
    scope: "read",
    inputSchema: worded(d.name, shapeOf(tool)),
    annotations: READ_LIVE,
    run: async (args, c: McpToolCtx) => (telegramEnabledFor(c.auth.tenantId) ? runChat(tool, args, c, null) : soon()),
  };
};

// --- writes -----------------------------------------------------------------------------------------------------------------------------------

/** The post tools take the album as `medias` besides `media` so the shared perform can check that every file of a carousel reached the chat tool. */
const withMedias = (tool: WriteTool): WriteTool => ({ ...tool, schema: (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).extend({ medias: z.array(z.string()).max(10).optional() }).strict() }) as WriteTool;

const FILE_ARGS = {
  media_id: z.string().trim().min(1).max(60).optional().describe("The id of ONE uploaded file of the workspace (a picture or a video)."),
  media_url: z.string().trim().min(1).max(1000).optional().describe("The https address of ONE file already uploaded to this workspace."),
  media_ids: z.array(z.string().trim().min(1).max(60)).min(2).max(10).optional().describe("2 to 10 uploaded files of the workspace, in the order they appear in the album."),
};

/** The chat's `media` ids are the attachments the shared perform makes: "a1" for one file, "a1".."aN" for an album. */
const toChatPost = (keys: string[]) => (a: Record<string, unknown>, m: { id: string } | undefined): Record<string, unknown> => {
  const list = Array.isArray(a.media_ids) ? (a.media_ids as unknown[]) : null;
  const media = list ? list.map((_, i) => `a${i + 1}`) : m ? [m.id] : undefined;
  return { ...Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])), ...(media ? { media, ...(list ? { medias: media } : {}) } : {}) };
};

function specOf(d: WriteDef): Spec {
  const base = writeOf(d.name);
  const post = d.name === "post_telegram" || d.name === "schedule_telegram_post";
  const chat = post ? withMedias(base) : base;
  const { media: _media, medias: _medias, ...rest } = shapeOfWrite(chat);
  const shape = post ? { ...rest, ...FILE_ARGS } : shapeOfWrite(base);
  const keys = Object.keys(rest);
  const plainKeys = Object.keys(shapeOfWrite(base));
  return {
    name: d.name,
    title: d.title,
    annotations: d.annotations,
    description: d.description,
    scope: d.scope,
    kind: d.kind,
    chat,
    inputSchema: { ...worded(d.name, shape), request_id: requestId },
    toChat: post ? toChatPost(keys) : (a) => Object.fromEntries(plainKeys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])),
  };
}

/** Each spec as a tool whose body is loaded on first use, so this file never needs writes.ts while the tool list is built. */
const writeFace = (d: WriteDef): McpToolDef => {
  const s = specOf(d);
  return {
    name: s.name,
    title: s.title,
    description: s.description,
    scope: s.scope,
    inputSchema: s.inputSchema,
    annotations: s.annotations,
    async run(args, c) {
      if (!telegramEnabledFor(c.auth.tenantId)) return soon();
      const { toolFor, whenToLocal } = await import("@/lib/mcp/tools/writes");
      let given = args;
      // A time with an offset (the usual ISO form) is turned into the workspace's own clock, as schedule_post does.
      if (d.name === "schedule_telegram_post") {
        const when = whenToLocal(args.when);
        if (!when.ok) return { text: when.sentence, isError: true };
        given = { ...args, when: when.local };
      }
      return toolFor(s).run(given, c);
    },
  };
};

/** The one-time link: a chat tool that only makes a code (owner or admin), shown over /mcp as a setting that adds something. Never audited with its text. */
const linkFace = (): McpToolDef => {
  const tool = chatOf(OWNER_LINK.name) as ReadTool;
  return {
    name: OWNER_LINK.name,
    title: OWNER_LINK.title,
    description: OWNER_LINK.description,
    scope: "message",
    inputSchema: {},
    annotations: SETTING,
    run: async (args, c) => (telegramEnabledFor(c.auth.tenantId) ? runChat(tool, args, c, null) : soon()),
  };
};

/** The Telegram tools of /mcp, in the order of the plan. Offered only when telegramEnabledFor(tenant): server.ts offered(). */
export const telegramTools: McpToolDef[] = [
  ...[...READS, ...(OWNER_ALERTS ? OWNER_READS : [])].map(readFace),
  ...[...WRITES, ...(OWNER_ALERTS ? OWNER_WRITES : [])].map(writeFace),
  ...(OWNER_ALERTS ? [linkFace()] : []),
].map(withReadFence);
