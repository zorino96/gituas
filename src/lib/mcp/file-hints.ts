// What an AI app reads in a tool RESULT about getting a file into Gituas. Results are live on every call, while an app's copy of the tool list
// is not: ChatGPT keeps the tool list it saw when Gituas was added and does not take a new tool until the person refreshes the connection. A
// connection added before add_chat_files existed (2026-12-15) therefore never offers it, and the model gives an upload link instead. These
// sentences reach such a connection anyway, so the person learns the one-time fix, and no app posts an older upload as a new picture.
import type { McpAuth } from "@/lib/mcp/auth";

/** For ChatGPT, where add_chat_files exists: a model that has the tool never needs this; one without it is on an out-of-date connection. */
export const OPENAI_REFRESH_HINT =
  "If the picture or video is in this chat (attached or made here) and add_chat_files is not among your Gituas tools, this ChatGPT connection to Gituas is out of date. " +
  "Tell the user in their language, once: open Settings, then Apps (or Connectors), then Gituas, and press Refresh, or delete Gituas there and add it again; then start a new chat, and the picture will go to Gituas without an upload page.";

/** For every app, on the list of uploads: an earlier upload is not the picture of this chat. */
export const OLD_MEDIA_NOTE =
  "These are earlier uploads only. A picture or video made or attached in this chat is not among them unless its id is listed; never post an earlier upload in its place without the user's clear yes.";

/** The extra sentence for get_upload_link, by app. Empty for apps that have no other way. */
export const uploadLinkHint = (auth: Pick<McpAuth, "client">): string => (auth.client === "openai" ? ` ${OPENAI_REFRESH_HINT}` : "");
