# Connect an AI app to Gituas

Server URL: `https://gituas.com/mcp` (Streamable HTTP, OAuth 2.1 with PKCE and dynamic client registration). Shop workspaces only. Hawalnoos (newsroom) is not included.

You need a Gituas account whose role may configure the workspace (owner or admin). The first time an app connects, a Gituas page asks you to pick the workspace and the permissions (Read your data, Create posts, Reply to comments, Send messages). Allow only what you need.

## Claude (claude.ai and the desktop app)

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
