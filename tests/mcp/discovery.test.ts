import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { GET as getMcp, POST as postMcp } from "@/app/mcp/route";
import { GET as getCard } from "@/app/.well-known/mcp/server-card.json/route";
import { GET as getCardShort } from "@/app/.well-known/mcp.json/route";
import { GET as getCatalog } from "@/app/.well-known/ai-catalog.json/route";
import { GET as getStandardCard } from "@/app/mcp/server-card/route";
import { protectedResourceMetadata } from "@/lib/mcp/oauth";
import { MCP_DESCRIPTION, MCP_ENDPOINT, mcpInfoUrl } from "@/lib/mcp/public-info";
import { SERVER_INFO } from "@/lib/mcp/server";
import { MCP_SCOPES } from "@/lib/mcp/tokens";
import { mcpTools } from "@/lib/mcp/tools";

afterEach(() => vi.unstubAllEnvs());

describe("AI catalog and the standard server card", () => {
  it("the catalog's one entry points to a card that keeps the v1 schema's rules", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    const res = getCatalog();
    expect(res.headers.get("content-type")).toBe("application/ai-catalog+json");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const catalog = await res.json();
    expect(catalog.specVersion).toBe("1.0");
    expect(catalog.entries).toEqual([expect.objectContaining({ identifier: "urn:air:gituas.com:mcp:gituas", type: "application/mcp-server-card+json", url: `${MCP_ENDPOINT}/server-card` })]);

    const cardRes = getStandardCard();
    expect(cardRes.headers.get("content-type")).toBe("application/mcp-server-card+json");
    const card = await cardRes.json();
    expect(card).toMatchObject({
      $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
      name: "com.gituas/gituas",
      version: SERVER_INFO.version,
      websiteUrl: mcpInfoUrl(),
      remotes: [{ type: "streamable-http", url: MCP_ENDPOINT }],
    });
    expect(card.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(card.description.length).toBeLessThanOrEqual(100);
    expect(card.tools).toBeUndefined();
  });

  it("neither is found while MCP is off", () => {
    vi.stubEnv("MCP_ENABLED", "");
    expect([getCatalog().status, getStandardCard().status]).toEqual([404, 404]);
  });
});

describe("MCP server card", () => {
  it("is version 1.0.6 and prints all three hints of every tool", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    const card = await (await getCard()).json();
    expect(card.serverInfo.version).toBe("1.0.6");
    expect(card.tools).toHaveLength(86);
    for (const t of card.tools) expect(t.annotations, t.name).toEqual(mcpTools.find((x) => x.name === t.name)!.annotations);
  });
  it("is not found while MCP is off", async () => {
    vi.stubEnv("MCP_ENABLED", "");
    expect(getCard().status).toBe(404);
  });

  it("describes the server, its transport, its sign-in and every tool it registers", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    const res = getCard();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=3600");
    const card = await res.json();
    expect(card.serverInfo).toEqual({ name: "gituas", title: "Gituas", version: SERVER_INFO.version });
    expect(card.description).toBe(MCP_DESCRIPTION);
    expect(card.websiteUrl).toBe(mcpInfoUrl());
    expect(card.icons).toEqual(["https://gituas.com/brand/gituas-mark-512.png"]);
    expect(card.transport).toEqual({ type: "streamable-http", url: "https://gituas.com/mcp" });
    expect(card.authentication).toEqual({ type: "oauth2", protectedResourceMetadata: "https://gituas.com/.well-known/oauth-protected-resource", scopes: [...MCP_SCOPES] });
    expect(card.tools).toHaveLength(mcpTools.length);
    expect(card.tools.map((t: { name: string }) => t.name)).toEqual(mcpTools.map((t) => t.name));
    for (const t of card.tools) {
      expect(t.title).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(typeof t.annotations.readOnlyHint).toBe("boolean");
      expect(t).not.toHaveProperty("inputSchema");
    }
  });

  it("is the same document at /.well-known/mcp.json", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    expect(await getCardShort().json()).toEqual(await getCard().json());
  });
});

describe("MCP endpoint discovery", () => {
  const get = (accept: string) => getMcp(new Request("https://gituas.com/mcp", { headers: { accept } }));

  it("sends a browser to the page that explains the server", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    const r = await get("text/html,application/xhtml+xml,*/*;q=0.8");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(mcpInfoUrl());
  });

  it("keeps 405 for an event-stream client and for no Accept header", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    expect((await get("text/event-stream")).status).toBe(405);
    expect((await get("text/html, text/event-stream")).status).toBe(405);
    expect((await get("application/json")).status).toBe(405);
    expect((await getMcp(new Request("https://gituas.com/mcp"))).status).toBe(405);
  });

  it("still answers 401 with the resource metadata header to an unsigned POST", async () => {
    vi.stubEnv("MCP_ENABLED", "1");
    const r = await postMcp(new Request("https://gituas.com/mcp", { method: "POST", body: "{}" }));
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe('Bearer resource_metadata="https://gituas.com/.well-known/oauth-protected-resource"');
  });

  it("names itself in the protected resource metadata", () => {
    expect(protectedResourceMetadata()).toMatchObject({
      resource: MCP_ENDPOINT,
      resource_name: "Gituas",
      resource_documentation: "https://gituas.com/en/connect-ai",
      resource_logo_uri: "https://gituas.com/brand/gituas-mark-512.png",
      scopes_supported: [...MCP_SCOPES],
    });
  });
});

describe("registry file docs/mcp/server.json", () => {
  const file = JSON.parse(readFileSync(path.join(process.cwd(), "docs", "mcp", "server.json"), "utf8"));
  it("has the namespaced name, a short description, the remote and a page that exists", () => {
    expect(file.name).toBe("com.gituas/gituas");
    expect(file.description.length).toBeLessThanOrEqual(100);
    expect(file.version).toBe(SERVER_INFO.version);
    expect(file.remotes).toEqual([{ type: "streamable-http", url: MCP_ENDPOINT }]);
    // The file is submitted by hand: it may name the connect guide until /en/mcp exists, and either address must be a page of the website.
    expect(["https://gituas.com/en/connect-ai", mcpInfoUrl()]).toContain(file.websiteUrl);
  });
});
