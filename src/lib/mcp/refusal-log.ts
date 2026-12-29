// One log line for a call that was turned back. Many refusals leave no audit row (nothing was done), and on 29 December 2026 that hid for hours
// why a story would not go out. The line holds the tool's name and which refusal it was: never a value, an id, an account name or an address.
import { mcpWords } from "@/lib/i18n/mcp-words";

const NAME = new Map(Object.entries(mcpWords("en").refuse).flatMap(([k, v]) => (typeof v === "string" ? [[v, k] as const] : [])));

export function refusalLine(tool: string, text: string): string {
  if (text.includes("Input validation error")) {
    const fields = [...new Set([...text.matchAll(/ at ([\w.[\]]{1,60})$/gm)].map((m) => m[1]))].slice(0, 6);
    return `mcp ${tool} refused: arguments at ${fields.join(", ") || "the top level"}`;
  }
  return `mcp ${tool} refused: ${NAME.get(text) ?? "in other words"}`;
}
