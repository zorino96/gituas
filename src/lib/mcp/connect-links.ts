// One place that builds every "connect your AI app" value: the server URL, the one-click deeplinks and the copy-ready snippets.
// Pure functions, no Node-only APIs, so the public guide (server) and the Settings card (client) can both import it.

export const MCP_URL = "https://gituas.com/mcp";
export const MCP_NAME = "gituas";

function b64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Cursor one-click install: config is the base64 of {"url": ...}. */
export function cursorLink(url: string = MCP_URL): string {
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${MCP_NAME}&config=${encodeURIComponent(b64(JSON.stringify({ url })))}`;
}

/** VS Code one-click install: the URL-encoded JSON of the server entry. */
export function vscodeLink(url: string = MCP_URL): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: MCP_NAME, type: "http", url }))}`;
}

/** Claude Code command. */
export function claudeCodeCommand(url: string = MCP_URL): string {
  return `claude mcp add --scope user --transport http ${MCP_NAME} ${url}`;
}

/** OpenCode: add the server for every project, then start the OAuth sign-in. Two lines, one copy; a pasted block runs both in order. */
export function opencodeCommand(url: string = MCP_URL): string {
  return `opencode mcp add ${MCP_NAME} --global --url ${url}
opencode mcp auth ${MCP_NAME}`;
}

/** Gituas in Claude's own directory. Added from there it can receive the files of a conversation, which an address added by hand cannot. */
export const CLAUDE_LISTING = "https://claude.ai/plugins/id/plugin_01GXsqJicC3hxrKVnL14qyvS?via=directory";

/** Google Antigravity: the entry of its MCP config (the field is serverUrl there). The terminal version takes the command in the steps. */
export function antigravitySnippet(url: string = MCP_URL): string {
  return JSON.stringify({ mcpServers: { [MCP_NAME]: { serverUrl: url } } }, null, 2);
}

/** Generic JSON snippet in the form most apps read (OAuth sign-in; keys go in an Authorization header). */
export function jsonSnippet(url: string = MCP_URL): string {
  return JSON.stringify({ mcpServers: { [MCP_NAME]: { type: "http", url } } }, null, 2);
}

/** Same snippet for a client without OAuth: the gk_ key is sent as a Bearer header (the user pastes their own key over the placeholder). */
export function jsonSnippetWithKey(url: string = MCP_URL): string {
  return JSON.stringify(
    { mcpServers: { [MCP_NAME]: { type: "http", url, headers: { Authorization: "Bearer gk_YOUR_KEY" } } } },
    null,
    2,
  );
}
