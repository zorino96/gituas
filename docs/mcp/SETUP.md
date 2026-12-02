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
claude mcp add --transport http gituas https://gituas.com/mcp
```

Then run `/mcp` inside Claude Code, choose gituas and authenticate in the browser.

## ChatGPT

1. Settings, then Connectors (Apps), then Advanced, and turn on Developer mode.
2. Create a connector. URL: `https://gituas.com/mcp`. Authentication: OAuth.
3. Allow in the Gituas page, then enable the connector in a chat.

Availability depends on your ChatGPT plan and region.

## OpenCode

Add to `opencode.json`:

```json
{
  "mcp": {
    "gituas": { "type": "remote", "url": "https://gituas.com/mcp", "enabled": true }
  }
}
```

Then run `opencode mcp auth gituas` and finish in the browser.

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
