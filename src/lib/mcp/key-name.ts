// The name of a personal API key is only a label for its owner ("My laptop"). People have typed requests to the AI into it
// ("reply to my comments") and pasted whole MCP settings, believing it is a chat; such a name is refused with a word on what the
// field is for. Pure, so Settings can check it before the server does.

/** Longest key name, in characters. */
export const KEY_NAME_MAX = 40;

/** The cleaned name, "" for none (the default label is used), or null when it is not a name (too long, settings, a link). */
export function keyNameOf(raw: unknown): string | null {
  const s = (typeof raw === "string" ? raw : "").replace(/[\x00-\x1f\x7f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if ([...s].length > KEY_NAME_MAX) return null;
  if (/[{}[\]"`]|https?:|mcpServers|bearer|gk_/i.test(s)) return null;
  return s;
}
