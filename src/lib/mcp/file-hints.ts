// What an AI app reads in a tool RESULT about getting a file into Gituas. Results are live on every call, while an app's copy of the tool list
// is not: ChatGPT keeps the tool list it saw when Gituas was added and does not take a new tool until the person refreshes the connection. A
// connection added before add_chat_files existed (2026-12-15) therefore never offers it, and the model gives an upload link instead. These
// sentences reach such a connection anyway, so the person learns the one-time fix, and no app posts an older upload as a new picture.
import type { McpAuth } from "@/lib/mcp/auth";

/** For ChatGPT, where add_chat_files exists: a model that has the tool never needs this; one without it is on an out-of-date connection. */
export const OPENAI_REFRESH_HINT =
  "If the picture or video is in this chat (attached or made here) and add_chat_files is not among your Gituas tools, this ChatGPT connection to Gituas is out of date. " +
  "Tell the user in their language, once: open Settings, then Apps (or Connectors), then Gituas, and press Refresh, or delete Gituas there and add it again; then start a new chat, and the picture will go to Gituas without an upload page.";

/** For ChatGPT, on the upload link: a model that holds add_chat_files uses it for a file of the chat and leaves the link unused. */
export const OPENAI_USE_TOOL_NOTE = "If add_chat_files is among your tools, use it for this file instead of this link.";

/** For every app, on the list of uploads: an earlier upload is not the picture of this chat. */
export const OLD_MEDIA_NOTE =
  "These are earlier uploads only. A picture or video made or attached in this chat is not among them unless its id is listed; never post an earlier upload in its place without the user's clear yes.";

/**
 * Gemini, until it can hand over a chat's files: Google's Connected Apps Platform is still a waitlist and the Gemini app sends no file to a
 * connected app. The moment a Gemini request declares that it can send files (the standard MCP files extension), this goes quiet by itself
 * and add_chat_files is offered instead (claude-files.ts), with no change here.
 */
export const geminiWaits = (auth: Pick<McpAuth, "fromGemini" | "uploadDeclared">): boolean => !!auth.fromGemini && !auth.uploadDeclared;

export const GEMINI_UPLOAD_NOTE =
  "Gemini cannot send pictures or videos from its chat to Gituas yet. Tell the user in their language, once: upload the picture or video on the Gituas website through this link (it opens gituas.com and takes the file from the phone or computer), then say it is done, and the post follows.";

/** The Gemini rule of the server instructions, put first like the chat-file rule of ChatGPT and Claude (server.ts). */
export const GEMINI_FILE_RULE =
  "A picture or video attached in this Gemini chat, or made by Gemini, cannot reach Gituas yet: when the user wants one posted, call get_upload_link at once, without asking first, and tell the user to upload it on the Gituas website through that link; never post an earlier upload in its place.";

/** The sentences put BEFORE the result of get_upload_link: for ChatGPT the refresh step and the use of add_chat_files (a model reads the start of a result first). Empty for every other app. */
export const uploadLinkLead = (auth: Pick<McpAuth, "client">): string => (auth.client === "openai" ? `${OPENAI_REFRESH_HINT} ${OPENAI_USE_TOOL_NOTE}\n` : "");

/** The extra sentence after the result of get_upload_link, by app. Empty for apps that have no other way (ChatGPT's comes first: uploadLinkLead). */
export const uploadLinkHint = (auth: Pick<McpAuth, "client" | "fromGemini" | "uploadDeclared">): string =>
  auth.client === "openai" ? "" : geminiWaits(auth) ? ` ${GEMINI_UPLOAD_NOTE}` : "";
