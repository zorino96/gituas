# Free MCP directories: status and drafts

Checked 2026-12-12 against the live sites and GitHub (read-only: no account created, nothing submitted, no PR or issue opened, nothing published). Server under check: `https://gituas.com/mcp` (Streamable HTTP, OAuth 2.1, 76 tools, version 1.0.2), registry name `com.gituas/gituas`, repo `https://github.com/zorino96/gituas` (public), manifest `docs/mcp/server.json`.

"Unverified" means the site blocked the check (Cloudflare 429/403 or JS-only page) and the statement is a best reading, not a confirmed fact.

## Summary table

| Directory | Listed? | How it lists | Owner action | Draft text |
| --- | --- | --- | --- | --- |
| Official MCP Registry (registry.modelcontextprotocol.io) | YES, but OLD: latest is 1.0.1 (published 2026-12-10); 1.0.0 also there (2026-12-09). 1.0.2 is NOT there; the repo is at 1.0.4 | `mcp-publisher publish` with HTTP auth for the domain gituas.com | Deploy 1.0.3, then publish it (steps in section 1); 1.0.2 can be skipped. Everything below that auto-imports (Glama, PulseMCP later) follows from this | Section 1 |
| Glama (glama.ai) | YES as a Connector: https://glama.ai/mcp/connectors/com.gituas/gituas (auto-imported from the registry). No Glama "server" page (glama.ai/mcp/servers/zorino96/gituas is 404). Status shows Unhealthy, 0% uptime, last tested 2026-12-12 02:04, no tools discovered | Auto-import from the official registry. Fixing health needs a claim plus a test profile (OAuth server) | Log in to Glama, claim the connector (DNS TXT record `_glama-claim.gituas.com` or file `https://gituas.com/.well-known/glama.json`; Glama shows the exact token only inside the claim dialog), then Admin > Test Profile and add a working test account. Re-test. Also add a link to the Glama page on gituas.com (needed by section 2) | Section 3 |
| punkpeye/awesome-remote-mcp-servers (GitHub) | NO | PR to README, section Social Media (the right list for a hosted-only server) | Glama backlink is in the repo (live after the 1.0.3 deploy); star the repo, fork, open the PR (needs the owner's GitHub account, I may not open PRs) | Section 2 (exact 3-line entry) |
| punkpeye/awesome-mcp-servers (GitHub, 99k stars) | PR already open: #22521 "Add Gituas MCP server ..." by zorino96, opened 2026-12-10, state OPEN, not merged | PR to README | Recommend closing #22521 and using the remote list instead: CONTRIBUTING says remote-only servers (no installable package) belong in awesome-remote-mcp-servers; the bot comment on #22521 demands a Glama **server** badge (`glama.ai/mcp/servers/OWNER/REPO`) which Gituas does not have (only a connector listing). The bot's own note says hosted endpoints can go to glama.ai/mcp/connectors, which is already done. Also the line sits out of alphabetical order (between "gigatypeaura" and "gwbischof") | Section 4 (what the bot asks and the alternative) |
| appcypher/awesome-mcp-servers | NO. Repo is ARCHIVED (last push 2026-05-06), cannot take PRs | n/a | None. Skip | none |
| wong2/awesome-mcp-servers and mcpservers.org | Not found in the repo README. mcpservers.org search is behind a Cloudflare challenge (unverified) | The repo says "We do not accept PRs", submit at https://mcpservers.org/submit. Free plan $0, review within 2 weeks; Premium $39 (not needed) | Fill the web form (login requirement not stated on the page) | Section 5 |
| PulseMCP (pulsemcp.com) | NO ("No servers found" for gituas) | Submissions AND listing changes are PAUSED (page text, 2026-12-12). It says to publish to the official registry and it will pick registry servers up automatically once it reopens | Nothing now except publishing 1.0.3 to the registry (section 1). Recheck in a few weeks | none |
| Smithery (smithery.ai) | Not found in the public server list (unverified: search API returned HTTP 500, docs URLs 404). Page banner says Smithery's MCP Proxy and managed identity shut down on 2026-10-31 | Not confirmed. Smithery normally lists after a login (GitHub) and a publish of the repo or a hosted URL | Open smithery.ai while logged in and look for the publish/add-server button; I could not confirm the exact URL or whether a hosted OAuth server is accepted after the Oct 31 change | Section 6 (fields to prepare) |
| mcp.so | NO (search page shows no Gituas) | Web form: https://mcp.so/submit?type=server. Type choices: MCP Server, Remote Server, MCP Client, AI Product. Needs Repository URL and Name. Paid $69 "auto submit" is optional; a Sign In link exists (login need for the free path is not stated) | Submit as type "Remote Server" | Section 7 |
| MCP Market (mcpmarket.com) | Unverified (site returned 429 to every request) | Third-party blog (Apideck, Oct 2026) says: GitHub repo URL form at mcpmarket.com/submit, free queue 4 to 6 weeks, $29 for 24-hour listing | Open mcpmarket.com/submit in a normal browser and paste the GitHub URL | Section 7 (same repo/name text) |
| mcptry | Could not find any directory by this name or a page for it (searches returned nothing). Unverified | unknown | Send me the URL if you have one | none |
| Cursor directory (cursor.directory) | Unverified (429). Cursor docs point to cursor.directory for community servers; the site has a "Submit a Plugin" entry | Web form (login likely) | Use "Submit a Plugin" on cursor.directory with the text from section 7 | Section 7 |
| TensorBlock/awesome-mcp-servers (+ tensorblock.co/mcp index), 1.3k stars, active | NO (no code hit, no PR) | Either a PR adding one line to `docs/social-media--content-platforms.md`, or the GitHub issue form "Add MCP server" (template `add-mcp-server.yml`) | Open the issue form or PR from the owner account | Section 8 |
| cline/mcp-marketplace | NO (no issue) | GitHub issue template `mcp-server-submission.yml` (repo URL). Repo last pushed 2025-06, probably dormant | Low priority, skip unless wanted | none |
| claude.ai directory (for reference) | YES, published today as community connector https://claude.ai/directory/connectors/gituas | already done | none | n/a |

## 1. Official registry: 1.0.4 to publish (publish steps, NOT executed)

Registry state read from `https://registry.modelcontextprotocol.io/v0/servers?search=com.gituas`:

- 1.0.0, status active, published 2026-12-09T21:04Z, isLatest=false
- 1.0.1, status active, published 2026-12-10T16:56Z, isLatest=true
- 1.0.2: absent

Local `docs/mcp/server.json` is at version 1.0.4 (the time zone change; a version that was never published can be skipped). Deploy 1.0.4 first, then publish. The domain is authenticated by the HTTP method: `https://gituas.com/.well-known/mcp-registry-auth` serves the public ed25519 key (`v=MCPv1; k=ed25519; p=...`). The matching private key (32-byte seed, hex) is owner-held; it is not in the repo and I did not look for it.

Steps, run by the owner on a machine that has the private key:

1. Install the publisher: download `mcp-publisher` for Windows from https://github.com/modelcontextprotocol/registry/releases and put it on PATH (or `brew install mcp-publisher` on Mac/Linux).
2. `cd C:\Users\Zorin\Desktop\gituas\docs\mcp` (the publisher reads `server.json` in the current folder).
3. Log in with the HTTP method for the namespace `com.gituas`:
   `mcp-publisher login http --domain gituas.com --private-key <HEX_SEED>`
   (if flags differ in the installed version, `mcp-publisher login --help` shows them; DNS auth is the alternative if the key is lost, it needs a `TXT` record on gituas.com).
4. `mcp-publisher publish`
5. Verify: `curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=com.gituas"` must list 1.0.4 with `isLatest: true`.

Version numbers cannot be re-used, so if `server.json` changes again, bump to 1.0.5 first. Note that 1.0.1 in the registry carries icons and repository, same as the local file, so nothing else differs except the version string.

## 2. punkpeye/awesome-remote-mcp-servers: exact entry

Rules read from its CONTRIBUTING.md:

- Must be a hosted server reachable at a public URL that answers an MCP `initialize` (CI checks this on every PR); public sign-up is fine.
- Must be listed as a Glama connector (done) and carry the connector badge.
- PR description must give the URL of a page on gituas.com that links back to the Glama connector listing. `https://gituas.com/en/mcp` links to it in the line "Also listed in" (in the repo since 1.0.3; check that it is live before opening the PR).
- The account that opens the PR must have starred the repo.
- Three-line entry; alphabetical, case-insensitive, inside the section; description one sentence ending with a period, at most 120 characters (ours is 96); marker 🔐 means OAuth.

Section: `### 📣 Social Media` (README line ~5861). Insert after the FluxSocial entry and before the Hasami-channel entry.

```markdown
- [Gituas](https://gituas.com/en/mcp) `https://gituas.com/mcp`
  [![Gituas MCP connector](https://glama.ai/mcp/connectors/com.gituas/gituas/badges/score.svg)](https://glama.ai/mcp/connectors/com.gituas/gituas)
  🔐 - Read comments and messages, reply and post on Facebook, Instagram, TikTok, YouTube and WhatsApp.
```

PR title: `Add Gituas (Social Media)`. PR body suggestion: "Hosted Streamable HTTP MCP server, OAuth 2.1 with PKCE and Dynamic Client Registration, registry name com.gituas/gituas. Glama connector: https://glama.ai/mcp/connectors/com.gituas/gituas. Page on our site that links to it: https://gituas.com/en/mcp. Disclosure: this is my own server."

Risk to know: the Glama badge currently shows an unhealthy connector (see Glama row), and the list's goal is to show working servers. Fix the Glama test profile first so the badge is green.

## 3. Glama: what to do

- The listing exists because Glama imports the official registry (it shows our description, `https://gituas.com/mcp`, transport Streamable HTTP, repository zorino96/gituas, categories Communication and Social Media).
- Health is failing because the endpoint needs OAuth and Glama has no test credentials. Page text: "If you are the author, claim ownership, then add or update a test profile under Admin > Test Profile."
- Claim methods offered on the page: DNS TXT record at `_glama-claim.gituas.com`, or a JSON file at `https://gituas.com/.well-known/glama.json` (a second option is `https://gituas.com/mcp/.well-known/glama.json`). The token value is shown only in the logged-in claim dialog; do not paste it into the repo. Cloudflare DNS for gituas.com is DNS-only, so the TXT record is simple to add.
- After the test profile works, Glama will discover the 76 tools and compute the quality score. That also unlocks the awesome-remote list (section 2).
- Glama has no Dockerfile-based "server" page for us. That is fine for hosted servers; do not add one just for the punkpeye bot.

## 4. punkpeye/awesome-mcp-servers PR #22521: current state and options

Open PR line (already submitted by the owner on 2026-12-10, file README.md, Social Media section):

```markdown
- [zorino96/gituas](https://github.com/zorino96/gituas) 📇 ☁️ - Read comments and messages, reply, publish and pull insights on Facebook Pages, Instagram, TikTok, YouTube and WhatsApp accounts, with OAuth scopes and a pending-record approval step before anything is published.
```

The automatic "glama-check" bot comment asks for (1) a Glama listing of the server and (2) a score badge after the description in the form `[![OWNER/REPO MCP server](https://glama.ai/mcp/servers/OWNER/REPO/badges/score.svg)](https://glama.ai/mcp/servers/OWNER/REPO)`. For Gituas the path `zorino96/gituas` does not exist on Glama (404), so the badge would be dead. Its P.S. says hosted endpoints can list at glama.ai/mcp/connectors (done). CONTRIBUTING of that repo says remote-only servers belong in awesome-remote-mcp-servers.

Options for the owner, best first:

1. Close #22521 with a short comment ("moving to awesome-remote-mcp-servers, per CONTRIBUTING") and submit the entry from section 2.
2. Keep #22521 and wait; it will most likely stay unmerged without the server badge.
3. If a connector badge is accepted there, the closest line would be: `- [Gituas/gituas](https://github.com/zorino96/gituas) [![Gituas MCP connector](https://glama.ai/mcp/connectors/com.gituas/gituas/badges/score.svg)](https://glama.ai/mcp/connectors/com.gituas/gituas) ☁️ - Read comments and messages, reply and post on Facebook, Instagram, TikTok, YouTube and WhatsApp.` (not documented as accepted; only use if a maintainer says so).

## 5. mcpservers.org (wong2 list) form text

Form fields seen: server name, category (dropdown), short description, repository/website/documentation link, official MCP Registry name (optional), checkbox for remote connection support, contact email, plan (choose Free).

- Name: `Gituas`
- Category: Social Media (or closest)
- Short description: `Read comments and messages, reply and post on Facebook, Instagram, TikTok, YouTube and WhatsApp. Hosted Streamable HTTP with OAuth 2.1; write actions wait for approval in the app.`
- Link: `https://gituas.com/en/mcp` (repo: `https://github.com/zorino96/gituas`)
- Registry name: `com.gituas/gituas`
- Remote connection: tick; URL `https://gituas.com/mcp`
- Contact email: the owner's public contact address (not stored here)
- Plan: Free ($0, up to 2 weeks)

## 6. Smithery: fields to prepare

I could not confirm the current publish URL or whether OAuth-hosted URL servers are accepted, so this is a preparation list only: name `Gituas`, remote URL `https://gituas.com/mcp`, repository `https://github.com/zorino96/gituas`, description `Read comments and messages, reply and post on Facebook, Instagram, TikTok, YouTube and WhatsApp.`, auth OAuth 2.1 (PKCE, DCR), icon `https://gituas.com/icons/icon-512.png`.

## 7. mcp.so, MCP Market, Cursor directory: shared text

- Type (mcp.so): Remote Server
- Name: `Gituas`
- Repository URL: `https://github.com/zorino96/gituas`
- Server URL: `https://gituas.com/mcp` (Streamable HTTP, OAuth 2.1 with PKCE and Dynamic Client Registration)
- Website: `https://gituas.com/en/mcp`
- Description: `Gituas lets an AI assistant read comments and messages and reply or post on Facebook, Instagram, TikTok, YouTube and WhatsApp for a shop. 76 tools. Anything that publishes or sends waits for the owner's approval in the app. Free tier included. Also in the official MCP Registry as com.gituas/gituas and in the Claude connector directory.`
- Tags: social media, instagram, facebook, whatsapp, tiktok, youtube, e-commerce, oauth, remote

## 8. TensorBlock/awesome-mcp-servers: one-line draft

File `docs/social-media--content-platforms.md`, add one bullet (same style as the existing hosted entries, alphabetical not enforced in the file):

```markdown
- [Gituas](https://gituas.com/en/mcp): Read comments and messages, reply and post on Facebook, Instagram, TikTok, YouTube and WhatsApp for a shop. 76 tools; anything that publishes or sends waits for approval in the app. Hosted Streamable HTTP at `https://gituas.com/mcp` with OAuth 2.1 (PKCE, Dynamic Client Registration). Official MCP Registry: `com.gituas/gituas`. Source: https://github.com/zorino96/gituas
```

If using the issue form instead, its fields are: Server name, Project URL, Best category, What can an agent do, Install or connection instructions, Transport, Auth requirements, Known supported clients, License, and a duplicate-check box. Suggested answers: `Gituas`; `https://gituas.com/en/mcp`; Social Media and Content Platforms; the description above; "Add remote server URL https://gituas.com/mcp, sign in with OAuth"; Streamable HTTP; OAuth 2.1 PKCE + DCR; Claude, ChatGPT, Cursor, Codex (see docs/mcp/SETUP.md); license of the repo (owner to confirm).

## 9. Order that gives the most for the least work

1. Deploy 1.0.4 and publish it to the official registry (section 1): one command, feeds Glama and PulseMCP.
2. Glama claim and test profile (section 3): turns the badge green.
3. Once the Glama link is live on gituas.com/en/mcp, the awesome-remote PR (section 2) and close #22521 (section 4).
4. mcpservers.org free form (section 5) and mcp.so form (section 7).
5. TensorBlock (section 8), then Smithery, MCP Market, Cursor directory when the owner can open them in a normal browser.
