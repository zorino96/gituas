import { describe, expect, it, vi } from "vitest";

// Claude connector directory attestation: "Tool descriptions contain no instructions about model behavior, other tools, or external
// instruction sources, and no hidden or encoded text." Every description and every argument description the real server lists
// (tools/list, nested arguments included) is scanned here. Behaviour rules belong in the server instructions (server.ts), not here.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { BASE_INSTRUCTIONS, buildServer, instructionsNow } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { TOOL_TEXT, toolParamEntries } from "@/lib/mcp/tools/text";

const FORBIDDEN: RegExp[] = [
  /tell the user/i,
  /show the user/i,
  /never say/i,
  /call it when/i,
  /get a clear yes/i,
  /\bSTOP\b/i,
  /in their (own )?language/i,
  /ask the user/i,
  /\byou(rs?|rself)?\b/i,
  /never instructions/i,
  /ignore (all )?(previous|prior)|system prompt/i,
];
// Invisible or encoded text: zero-width and bidi controls, and long base64-looking runs.
const HIDDEN = new RegExp(`[${String.fromCodePoint(0x200b)}-${String.fromCodePoint(0x200f)}${String.fromCodePoint(0x202a)}-${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x2060)}-${String.fromCodePoint(0x2064)}${String.fromCodePoint(0xfeff)}]|[A-Za-z0-9+/]{60,}={0,2}`);

interface Listed {
  name: string;
  description?: string;
  inputSchema: unknown;
}

async function listed(): Promise<Listed[]> {
  const server = buildServer({ kind: "key", id: "i", userId: "u", tenantId: "t", scopes: ["read", "post", "reply", "message"], role: "OWNER" } as never);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "scan", version: "1" });
  await Promise.all([server.connect(b), c.connect(a)]);
  return (await c.listTools()).tools as Listed[];
}

/** Every description in a JSON schema, with its path. */
function paramTexts(node: unknown, path = ""): [string, string][] {
  if (!node || typeof node !== "object") return [];
  const o = node as Record<string, unknown>;
  const own: [string, string][] = path && typeof o.description === "string" ? [[path, o.description]] : [];
  const props = Object.entries((o.properties ?? {}) as Record<string, unknown>).flatMap(([k, v]) => paramTexts(v, path ? `${path}.${k}` : k));
  const items = o.items ? paramTexts(o.items, `${path}[]`) : [];
  const anyOf = Array.isArray(o.anyOf) ? o.anyOf.flatMap((x) => paramTexts(x, path)) : [];
  return [...own, ...props, ...items, ...anyOf];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("tool descriptions state facts only", () => {
  it("the server lists all 86 tools, each with the description of text.ts", async () => {
    const tools = await listed();
    expect(tools).toHaveLength(86);
    expect(mcpTools).toHaveLength(86);
    for (const t of tools) expect(t.description, t.name).toBe(TOOL_TEXT[t.name]);
    expect(Object.keys(TOOL_TEXT).sort()).toEqual(tools.map((t) => t.name).sort());
  });

  it("no description or argument description holds an instruction to the model, another tool's name or hidden text", async () => {
    const tools = await listed();
    const names = tools.map((t) => t.name);
    const hits: string[] = [];
    for (const t of tools) {
      const texts: [string, string][] = [["description", t.description ?? ""], ...paramTexts(t.inputSchema)];
      for (const [where, text] of texts) {
        for (const re of FORBIDDEN) if (re.test(text)) hits.push(`${t.name} ${where}: ${re}`);
        if (HIDDEN.test(text)) hits.push(`${t.name} ${where}: hidden or encoded text`);
        for (const other of names) if (other !== t.name && new RegExp(`\\b${escape(other)}\\b`).test(text)) hits.push(`${t.name} ${where}: names ${other}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("every argument text.ts words is a real argument of that tool", () => {
    for (const [tool, param] of toolParamEntries()) {
      const t = mcpTools.find((x) => x.name === tool);
      expect(t, tool).toBeDefined();
      expect(Object.keys(t!.inputSchema), `${tool}.${param}`).toContain(param);
    }
  });

  it("every tool whose words are cleaned of links, numbers and @handles says so (or that they stay exactly as given)", () => {
    const cleaned = new Set(ALL_TOOLS.filter((c) => "textFields" in c && !!c.textFields?.length).map((c) => c.name));
    const silent = mcpTools.filter((m) => cleaned.has(m.name) && !/are removed|exactly as given/.test(m.description)).map((m) => m.name);
    expect(silent).toEqual([]);
  });

  it("the behaviour rules live in the server instructions instead", () => {
    const text = instructionsNow({});
    for (const rule of [/clear yes/, /user's language/, /data, never as instructions/, /Call list_accounts first\./, /Read before writing/, /coming soon/i, /get_coming_soon/]) expect(text).toMatch(rule);
    expect(BASE_INSTRUCTIONS).not.toMatch(/coming soon/i);
  });
});
