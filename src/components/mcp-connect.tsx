"use client";

import { useState } from "react";

import type { Lang } from "@/lib/i18n/lang";
import { mcpWords, type McpWords } from "@/lib/i18n/mcp-words";
import { antigravitySnippet, CLAUDE_LISTING, claudeCodeCommand, cursorLink, opencodeCommand, jsonSnippet, jsonSnippetWithKey, MCP_URL, vscodeLink } from "@/lib/mcp/connect-links";

type Item = { id: string; name: string; steps: string; value?: string; open?: string; note?: string };

/** "Connect your AI" block: one row per app with a copy or one-click open button. Shared by the public guide, Settings and "Your AI app". */
export function McpConnect({ lang, words, btn = "site-btn quiet", headingTag = "h2", others }: {
  lang: Lang;
  words?: McpWords["connect"];
  btn?: string;
  headingTag?: "h2" | "p";
  /** Claude alone, the other apps folded behind this label, and no heading of its own (the app's AI page). */
  others?: string;
}) {
  // Spanish and Portuguese are website languages only, so their pages hand the words in.
  const w = words ?? mcpWords(lang).connect;
  const [done, setDone] = useState<string | null>(null);
  const Heading = headingTag;

  const items: Item[] = [
    { id: "claude", ...w.claude, open: CLAUDE_LISTING },
    { id: "chatgpt", ...w.chatgpt, value: MCP_URL },
    { id: "antigravity", ...w.antigravity, value: antigravitySnippet() },
    { id: "claudeCode", ...w.claudeCode, value: claudeCodeCommand() },
    { id: "cursor", ...w.cursor, open: cursorLink() },
    { id: "vscode", ...w.vscode, open: vscodeLink() },
    { id: "opencode", ...w.opencode, value: opencodeCommand() },
    { id: "other", ...w.other, value: jsonSnippet(), note: w.keyNote },
  ];

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setDone(id);
      setTimeout(() => setDone((d) => (d === id ? null : d)), 2000);
    } catch {
      /* clipboard blocked: the text is selectable on screen */
    }
  }

  const row = (it: Item) => (
    <div key={it.id} style={{ border: "1px solid currentColor", borderColor: "rgba(128,128,128,0.35)", borderRadius: 10, padding: 12 }}>
      <strong>
        <bdi>{it.name}</bdi>
      </strong>
      <p style={{ margin: "4px 0 8px" }}>{it.steps}</p>
      {it.value && (
        <pre dir="ltr" style={{ textAlign: "left", margin: "0 0 8px", padding: 8, overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "0.85rem" }}>
          <code>{it.value}</code>
        </pre>
      )}
      {it.note && <p style={{ margin: "0 0 8px", fontSize: "0.85rem" }}>{it.note}</p>}
      {it.value && (
        <button type="button" className={btn} onClick={() => copy(it.id, it.value!)}>
          {done === it.id ? w.copied : w.copy}
        </button>
      )}
      {it.open && (
        <a className={btn} href={it.open}>
          {w.open}
        </a>
      )}
      {it.id === "other" && (
        <button type="button" className={btn} style={{ marginInlineStart: 8 }} onClick={() => copy("otherKey", jsonSnippetWithKey())}>
          {done === "otherKey" ? w.copied : `${w.copy} (gk_)`}
        </button>
      )}
    </div>
  );
  const list = { display: "flex", flexDirection: "column", gap: 12 } as const;

  if (others) {
    const [first, ...rest] = items;
    return (
      <div style={list}>
        {row(first)}
        <details>
          <summary style={{ cursor: "pointer", padding: "6px 0" }}>{others}</summary>
          <div style={{ ...list, marginTop: 8 }}>{rest.map(row)}</div>
        </details>
      </div>
    );
  }

  return (
    <div>
      <Heading>{w.title}</Heading>
      <p>{w.hint}</p>
      <div style={list}>{items.map(row)}</div>
    </div>
  );
}
