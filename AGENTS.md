<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Gituas rules

- Deploy only with `npm run ship` (`npm run ship -- --check` runs every check without deploying). Never run `railway up` by hand.
- Every fixed chat fault gets a golden case in `tests/golden/cases.ts` (`scripts/golden.mts` replays them with the real model), so the same fault cannot come back unseen.
- A new or changed MCP tool reaches a ChatGPT connection only after the person refreshes it (ChatGPT keeps the tool list it saw when Gituas was added). Never let an everyday flow depend on a new tool alone: keep the old way working, and say the refresh step in a tool RESULT that old connections already call (results are live; see `src/lib/mcp/file-hints.ts`).
