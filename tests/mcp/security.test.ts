import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const h = vi.hoisted(() => ({ codes: [] as Row[], links: [] as Row[], grants: [] as Row[] }));
const lt = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => row[k] < (v as Row).lt);
vi.mock("@/lib/db", () => ({
  db: {
    mcpAuthCode: { deleteMany: async ({ where }: { where: Row }) => del(h.codes, where) },
    mcpLink: { deleteMany: async ({ where }: { where: Row }) => del(h.links, where) },
    mcpGrant: { deleteMany: async ({ where }: { where: Row }) => del(h.grants, where) },
  },
}));
function del(rows: Row[], where: Row) {
  const keep = rows.filter((r) => !lt(r, where));
  const count = rows.length - keep.length;
  rows.splice(0, rows.length, ...keep);
  return { count };
}

import { routeFor } from "@/lib/hosts";
import { pruneMcp } from "@/lib/mcp/cleanup";

const NEXT = { kind: "next" };

describe("routing on the shop domain", () => {
  it("passes the MCP endpoint, consent, link pages and discovery documents through", () => {
    for (const p of ["/mcp", "/mcp-oauth/authorize", "/mcp-link/connect", "/mcp-link/upload", "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      expect(routeFor("gituas.com", p, "?t=abc")).toEqual(NEXT);
    }
  });
  it("keeps the path and query when www hands over to gituas.com", () => {
    expect(routeFor("www.gituas.com", "/mcp", "")).toEqual({ kind: "redirect", url: "https://gituas.com/mcp", permanent: true });
    expect(routeFor("www.gituas.com", "/.well-known/oauth-authorization-server", "")).toEqual({
      kind: "redirect", url: "https://gituas.com/.well-known/oauth-authorization-server", permanent: true,
    });
    expect(routeFor("www.gituas.com", "/mcp-link/connect", "?t=x.y")).toEqual({ kind: "redirect", url: "https://gituas.com/mcp-link/connect?t=x.y", permanent: true });
  });
  it("moves MCP paths off the newsroom domain to the shop, without touching other newsroom rules", () => {
    expect(routeFor("hawalnoos.com", "/mcp", "")).toEqual({ kind: "redirect", url: "https://gituas.com/mcp" });
    expect(routeFor("hawalnoos.com", "/.well-known/oauth-authorization-server", "")).toEqual({ kind: "redirect", url: "https://gituas.com/.well-known/oauth-authorization-server" });
    expect(routeFor("www.hawalnoos.com", "/mcp-oauth/authorize", "?x=1")).toEqual({ kind: "redirect", url: "https://gituas.com/mcp-oauth/authorize?x=1" });
    expect(routeFor("hawalnoos.com", "/newsroom/news", "")).toEqual(NEXT);
    expect(routeFor("hawalnoos.com", "/", "")).toEqual({ kind: "rewrite", path: "/newsroom" });
  });
  it("does not capture look-alike paths", () => {
    expect(routeFor("gituas.com", "/mcpx", "")).toEqual(NEXT);
    expect(routeFor("hawalnoos.com", "/mcpx", "")).toEqual(NEXT);
    expect(routeFor("hawalnoos.com", "/mcp-other", "")).toEqual(NEXT);
  });
  it("leaves other shop rules as they were", () => {
    expect(routeFor("gituas.com", "/", "")).toEqual({ kind: "rewrite", path: "/welcome" });
    expect(routeFor("gituas.com", "/newsroom/news", "")).toEqual({ kind: "redirect", url: "https://hawalnoos.com/newsroom/news" });
  });
});

describe("cleanup", () => {
  beforeEach(() => { h.codes.length = h.links.length = h.grants.length = 0; });
  it("deletes expired codes and links (after an hour of grace) and long-dead grants, nothing else", async () => {
    const now = Date.now();
    const at = (ms: number) => new Date(now + ms);
    h.codes.push({ id: "old", expiresAt: at(-2 * 3_600_000) }, { id: "grace", expiresAt: at(-60_000) }, { id: "live", expiresAt: at(30_000) });
    h.links.push({ id: "old", expiresAt: at(-2 * 3_600_000) }, { id: "live", expiresAt: at(600_000) });
    h.grants.push({ id: "dead", refreshExpiresAt: at(-31 * 86_400_000) }, { id: "recent", refreshExpiresAt: at(-86_400_000) }, { id: "live", refreshExpiresAt: at(86_400_000) });
    expect(await pruneMcp(now)).toEqual({ codes: 1, links: 1, grants: 1 });
    expect(h.codes.map((r) => r.id)).toEqual(["grace", "live"]);
    expect(h.links.map((r) => r.id)).toEqual(["live"]);
    expect(h.grants.map((r) => r.id)).toEqual(["recent", "live"]);
  });
});

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const ROOTS = ["src/lib/mcp", "src/app/mcp", "src/app/api/mcp", "src/app/mcp-oauth", "src/app/mcp-link", "src/app/.well-known"];
const files = ROOTS.flatMap((r) => { try { return sources(r); } catch { return []; } });

describe("secrets never leave", () => {
  it("scans the MCP area", () => expect(files.length).toBeGreaterThan(10));
  it("logs only fixed words, never a token, hash, key, code, link or body", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/console\.\w+\(([^;]*)\)/g)) {
        expect(m[1], `${f}: ${m[0]}`).not.toMatch(/token|hash|secret|code\b|verifier|authorization|bearer|password|\bkey\b|link|\burl\b|body|req\b/i);
      }
    }
  });
  it("never selects or returns a stored hash from the OAuth and tool layers", () => {
    const outward = files.filter((f) => /api[\/]mcp|mcp[\/]tools|\.well-known/.test(f));
    for (const f of outward) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/(accessHash|refreshHash|codeHash|keyHash|tokenHash)\s*:\s*true/);
      expect(src, f).not.toMatch(/json\([^)]*(accessHash|refreshHash|codeHash|keyHash|tokenHash)/);
    }
  });
  it("puts a link token in no audit row or log", () => {
    for (const f of files.filter((x) => /tools[\/]/.test(x))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/auditLog\.create\(([\s\S]*?)\)\s*[;.]/g)) expect(m[1], f).not.toMatch(/\burl\b|token|link/i);
    }
  });
});

describe("CORS only on the OAuth surface", () => {
  it("answers preflight on metadata, register, token and revoke", async () => {
    const mods = await Promise.all([
      import("@/app/.well-known/oauth-authorization-server/route"),
      import("@/app/.well-known/oauth-protected-resource/route"),
      import("@/app/.well-known/oauth-protected-resource/mcp/route"),
      import("@/app/api/mcp/oauth/register/route"),
      import("@/app/api/mcp/oauth/token/route"),
      import("@/app/api/mcp/oauth/revoke/route"),
    ]);
    for (const m of mods) {
      const r = await m.OPTIONS();
      expect(r.status).toBe(204);
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
    }
  });
  it("sets no wildcard origin on the MCP route or the personal-link pages", () => {
    for (const f of files.filter((x) => /src[\/]app[\/]mcp[\/]|mcp-link|mcp-oauth|api[\/]mcp[\/]upload/.test(x))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/access-control-allow-origin/i);
    }
  });
});
