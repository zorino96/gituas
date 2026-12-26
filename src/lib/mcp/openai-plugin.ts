// What only ChatGPT's directory plugin is shown (McpAuth.plugin; client-trust.ts isOpenAiPlugin). OpenAI reviews this face against its plugin
// guidelines: annotations that state every side effect, descriptions with no upgrade talk, results that recommend no plan, no upload box, and
// no "press Refresh" advice, because OpenAI manages the plugin's tool list and its user cannot act on it. server.ts applies these maps where a
// tool is listed and where a result is returned. Custom ChatGPT connectors, Claude and every other app never pass through here.
import { OPENAI_REFRESH_HINT } from "@/lib/mcp/file-hints";
import { TELEGRAM_REFRESH_HINT } from "@/lib/mcp/telegram-hints";
import type { McpToolDef } from "@/lib/mcp/tools/types";
import { UPLOAD_META_KEY } from "@/lib/mcp/upload-app";

/**
 * Where the plugin's hints differ. The first two save something or spend the workspace's AI allowance, so they are not read-only; the others
 * queue, start, stop or overwrite something. The tool definitions stay as they are: read-fence.ts counts platform reads by them.
 */
export const PLUGIN_HINTS: Readonly<Record<string, Partial<McpToolDef["annotations"]>>> = {
  read_message_file: { readOnlyHint: false },
  get_tiktok_boost_brief: { readOnlyHint: false, destructiveHint: true },
  schedule_post: { destructiveHint: true },
  create_rule: { destructiveHint: true },
  resume_rule: { destructiveHint: true },
  pause_rule: { destructiveHint: true },
  repair_telegram_webhook: { destructiveHint: true },
};

type Edit = readonly [string | RegExp, string];

/** Where the plugin's title differs. */
const PLUGIN_TITLES: Readonly<Record<string, string>> = { get_coming_soon: "What is not available yet" };

/** A feature that waits for a platform is said as not available, never announced. Only with Gituas' name: a buyer's "coming soon" stays. */
const NOT_ANNOUNCED: Edit = [/\b(is|are) coming soon to Gituas\b/g, "$1 not available in Gituas yet"];

/** In every tool and argument description. */
export const PLUGIN_WORDS: readonly Edit[] = [
  NOT_ANNOUNCED,
  [/\b(is|are) coming soon\b/g, "$1 not available yet"],
  ["; paid plans have no count limit", ""],
  ["the owner did not write are removed", "that do not match the details saved for this shop are removed"],
];

/** In one tool's description. tests/mcp/openai-plugin.test.ts fails when a base text changes and an edit here no longer finds its words. */
export const PLUGIN_TOOL_WORDS: Readonly<Record<string, readonly Edit[]>> = {
  get_coming_soon: [["a coming-soon sentence (message)", "one sentence about it (message)"]],
  // The link's own upload API is an operation outside the reviewed tools, and asks the model to handle a token.
  get_upload_link: [[/\s*The link carries a token t [\s\S]*$/, ""]],
  read_message_file: [[/Read only\.$/, "It sends nothing. Hearing a voice note or a video uses AI allowance, and a voice note's words are kept with its message."]],
  get_tiktok_boost_brief: [["unless `refresh` is true.", "unless `refresh` is true. A new plan is kept in the workspace, and `refresh` true replaces the kept one."]],
  list_conversations: [
    ["carries media.url, a link to the copy stored by Gituas for this workspace.", "carries media.type."],
    ["has fileId, the id the message-file reader takes.", "has fileId, the id the message-file reader takes. Opening a conversation hears no voice note: words already stored are shown, and a voice note not yet heard is marked as such, for the message-file reader to hear."],
  ],
};

const edit = (text: string, edits: readonly Edit[]): string => edits.reduce((t, [from, to]) => (typeof from === "string" ? t.split(from).join(to) : t.replace(from, to)), text);

export interface Listing {
  title: string;
  description: string;
  inputSchema: McpToolDef["inputSchema"];
  annotations: McpToolDef["annotations"];
  meta?: McpToolDef["meta"];
}

/** One tool as the plugin's list shows it. */
export function pluginListing(name: string, base: Listing): Listing {
  const inputSchema = Object.fromEntries(
    Object.entries(base.inputSchema).map(([key, schema]) => {
      const text = schema.description;
      const worded = text ? edit(text, PLUGIN_WORDS) : text;
      return [key, worded && worded !== text ? schema.describe(worded) : schema];
    }),
  );
  // No upload box: the listing names no UI resource. Other _meta (ChatGPT's file arguments) stays.
  const { ui: _ui, "openai/outputTemplate": _template, ...meta } = base.meta ?? {};
  return {
    title: PLUGIN_TITLES[name] ?? base.title,
    description: edit(edit(base.description, PLUGIN_TOOL_WORDS[name] ?? []), PLUGIN_WORDS),
    inputSchema,
    annotations: { ...base.annotations, ...PLUGIN_HINTS[name] },
    meta,
  };
}

/** The sentence of get_upload_link about the box in the chat (tools/links.ts); the plugin has no box. */
export const UPLOAD_BOX_SENTENCE = " Where this app shows Gituas' upload box under this answer, the user can pick the file there instead; the box then writes the media id into the chat.";
/** The same promise in the server instructions (server.ts CHAT_FILE_RULE). */
export const UPLOAD_BOX_ASIDE = " (where the app can, it shows an upload box in the chat for the same file)";

export const PLUGIN_RESULT_EDITS: readonly Edit[] = [
  // A plan is never recommended (chat/tools/rules-words.ts and rules-posts.ts, as sentences.ts words it): the fact stays.
  [" A higher plan covers more posts.", ""],
  [" A higher plan (get_plan) covers more posts.", ""],
  [UPLOAD_BOX_SENTENCE, ""],
  // Nothing is announced (platform/coming-soon.ts, tools/soon.ts).
  NOT_ANNOUNCED,
  ["directly from Gituas is coming soon.", "directly from Gituas is not available yet."],
  ["tell them it is coming soon and offer", "tell them it is not available yet and offer"],
  // "Press Refresh, or add Gituas again": only the useful half of each sentence stays.
  [`${OPENAI_REFRESH_HINT} `, ""],
  [`${OPENAI_REFRESH_HINT}\n`, ""],
  [`${TELEGRAM_REFRESH_HINT}\n`, ""],
  [TELEGRAM_REFRESH_HINT, ""],
  // telegram-hints.ts OWNER_ALERTS_SENTENCE; inside wrapped data it may be cut short and end with "…".
  [/\s*If get_telegram_owner_link is not among[^"\n]*?(?:start a new chat\.|…)/g, ""],
];

/** A result's text as the plugin reads it. */
export const pluginText = (text: string): string => edit(text, PLUGIN_RESULT_EDITS);

/** A result's _meta without what only the upload box reads. */
export function pluginMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const { [UPLOAD_META_KEY]: _box, ...rest } = meta;
  return rest;
}
