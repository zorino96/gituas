# Connect an AI app to Gituas

Server URL: `https://gituas.com/mcp` (Streamable HTTP, OAuth 2.1 with PKCE and dynamic client registration). Shop workspaces only. Hawalnoos (newsroom) is not included.

You need a Gituas account whose role may configure the workspace (owner or admin). The first time an app connects, a Gituas page asks you to pick the workspace and the permissions (Read your data, Create posts, Reply to comments, Send messages). Allow only what you need.

## Claude (claude.ai and the desktop app)

Easiest: open the Gituas page in the Claude Directory, https://claude.ai/directory/connectors/gituas , and press Connect. Sign in to Gituas, choose the workspace and permissions, and allow.

Or add it by hand:

1. Open Settings, then Connectors, then Add custom connector.
2. Name: Gituas. URL: `https://gituas.com/mcp`.
3. Connect, sign in to Gituas if asked, choose the workspace and permissions, and allow.
4. Start a chat and ask: "List my Gituas accounts."

## Claude Code

```
claude mcp add --scope user --transport http gituas https://gituas.com/mcp
```

Then type `/mcp` in Claude Code, choose gituas > Authenticate, and sign in in the browser.

## ChatGPT

1. Settings, then Apps (Connectors), then Advanced, and turn on Developer mode. Custom MCP servers are only offered on plans that include it; the menu names change between ChatGPT versions (some show "Plugins" and "Add custom MCP server").
2. Create a new connector (Add custom MCP server). Name: Gituas. Server URL: `https://gituas.com/mcp` (Streamable HTTP). Authentication: OAuth. Leave the client ID and secret empty: ChatGPT registers itself.
3. Accept the risk notice and create it. ChatGPT opens the Gituas page: sign in, choose the workspace and permissions, press Allow.
4. In a new chat, open the + menu, More, choose Gituas (developer mode), and ask: "List my Gituas accounts." ChatGPT asks you to confirm each write action (posting, replying, messaging); read tools run without asking.

ChatGPT redirects back to `https://chatgpt.com/connector_platform_oauth_redirect` (or a per-connector `https://chatgpt.com/connector/oauth/...` address); both are accepted at registration. If the connector says "invalid_client" after you delete and re-create it, remove it in ChatGPT and add it again so it registers a fresh client. Availability depends on your ChatGPT plan, workspace admin settings and region.

## OpenCode

Add to `opencode.json`:

Current OpenCode versions put servers under `mcp.servers` (older versions put the name straight under `mcp`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "gituas": { "type": "remote", "url": "https://gituas.com/mcp" }
    }
  }
}
```

Remote servers use OAuth by default, so do not set `"oauth": false` and do not add a client ID. Then run `opencode mcp auth gituas` (or `/mcps` inside OpenCode), sign in to Gituas in the browser that opens, choose the workspace and permissions, and press Allow. OpenCode registers itself and listens on a local `http://127.0.0.1:<port>/mcp/oauth/callback` address, which Gituas accepts. To sign in again or switch workspace, run `opencode mcp logout gituas` first. Over SSH or in a container, copy the address of the failed browser page into the prompt OpenCode shows.

## Codex (CLI, IDE extension and the ChatGPT desktop app's Codex)

The CLI, the IDE extension and the desktop app share one `config.toml`, so adding Gituas once is enough. Add this to `~/.codex/config.toml` (on Windows `C:\Users\<you>\.codex\config.toml`):

```toml
[mcp_servers.gituas]
url = "https://gituas.com/mcp"
```

OAuth is Codex's default sign-in for a remote server, so add nothing else: no client ID, no secret, no `--oauth-client-id`. Then run:

```
codex mcp login gituas
```

Sign in to Gituas in the browser that opens, choose the workspace and permissions, and press Allow. On a machine without a browser run `codex mcp login gituas --no-browser`, open the printed address on another device, sign in, and paste the full redirect address back into the terminal. Check with `codex mcp list` (or `/mcp` inside Codex) and ask: "List my Gituas accounts."

Shortcut from the terminal: `codex mcp add gituas --url https://gituas.com/mcp`. The official Codex page only shows `--url` together with `--oauth-client-id`, so this form without a client ID is not verified; if it complains, use the `config.toml` block above.

In the IDE extension: gear menu, MCP servers, Add server, choose Streamable HTTP, enter `https://gituas.com/mcp`, save, Restart extension, then press Authenticate when it asks you to sign in. In the ChatGPT desktop app: Settings, MCP servers, add the server, save, restart; type `/mcp` in the message box to see connected servers.

Codex listens on a local `http://127.0.0.1:<port>/callback` address, which Gituas accepts at registration. If sign-in fails there, set `mcp_oauth_callback_port = 5555` in `config.toml` and try again.

## Google Antigravity (IDE, App and the `agy` CLI)

In the IDE: open the three dots (...) at the top of the agent side panel, choose MCP Servers, then Manage MCP Servers, then View raw config. This opens `mcp_config.json` (global: `~/.gemini/config/mcp_config.json`; per workspace: `.agents/mcp_config.json`). Add Gituas inside `mcpServers` and save:

```json
{
  "mcpServers": {
    "gituas": {
      "serverUrl": "https://gituas.com/mcp"
    }
  }
}
```

The key for a remote address is `serverUrl` (`url` also works). Antigravity only talks to Streamable HTTP servers, which Gituas is. Do not add an `oauth` object or headers: Antigravity signs in with OAuth 2.0 (PKCE) and registers itself.

Sign in: in the Antigravity App open Customizations, Installed, MCP Servers, and press Authenticate next to gituas. Sign in to Gituas in the browser, choose the workspace and permissions, press Allow, copy the authorization code the page shows, paste it into the "Enter authorization code" box and press Submit. The server then reconnects by itself. In the CLI type `/mcp`, pick gituas (marked Auth Needed), press Enter, choose Authenticate, and paste the code into the terminal. The Antigravity IDE documentation does not describe an Authenticate button, so in the IDE the sign-in may start the first time a tool is used; if it does not, use the App or the CLI. Then ask: "List my Gituas accounts."

CLI shortcut: `agy mcp add --type http gituas https://gituas.com/mcp` (adapted from the official example for remote servers without the header; not verified for Gituas).

Antigravity's redirect is `https://antigravity.google/oauth-callback`; Gituas accepts any https redirect at registration, but this was not tested live.

## API key fallback

For an app that cannot do OAuth, create a personal API key in Gituas, Settings, Connected AI apps, API keys (up to 5 per workspace; shown once). Send it as a header on every request:

```
Authorization: Bearer YOUR_GITUAS_KEY
```

Replace `YOUR_GITUAS_KEY` with your own key. Never put a key in a public repository or a chat. Revoke it in the same place if it leaks.

## Good to know

- Access tokens last 1 hour and refresh for 30 days; the app does this by itself.
- Disconnect any app in Settings, Connected AI apps. The last actions of each app are listed there.
- Give the AI the rules in `GITUAS-SKILL.md`.
- Your data goes to the AI app you choose, under its own terms. Gituas does not send it anywhere else.
