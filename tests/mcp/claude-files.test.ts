import { createHash } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Claude's file transfers, through the real /mcp route, the real library of the 2026-07-28 revision and the real PUT route. Only the database and
// the storage are replaced. The request shapes are the ones of https://claude.com/docs/connectors/building/files.md.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({ links: [] as Row[], media: [] as Row[], puts: [] as Row[], grants: [] as Row[], clients: [] as Row[], counted: 0, rule: null as Error | null, seq: 0, role: "OWNER" }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    $transaction: (xs: Promise<unknown>[]) => Promise.all(xs),
    mcpLink: {
      create: async ({ data }: Row) => {
        const row = { id: `l${++h.seq}`, usedAt: null, createdAt: new Date(), ...data };
        h.links.push(row);
        return { id: row.id };
      },
      findUnique: async ({ where }: Row) => h.links.find((l) => l.tokenHash === where.tokenHash) ?? null,
      findMany: async ({ where }: Row) => h.links.filter((l) => where.id.in.includes(l.id) && l.tenantId === where.tenantId && l.purpose === where.purpose),
      update: async ({ where, data }: Row) => Object.assign(h.links.find((l) => l.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => {
        const hit = h.links.filter((l) => l.id === where.id && !l.usedAt && (!where.expiresAt || l.expiresAt > where.expiresAt.gt));
        for (const l of hit) Object.assign(l, data);
        return { count: hit.length };
      },
    },
    mcpMedia: {
      create: async ({ data }: Row) => {
        const r = { id: `m${++h.seq}`, ...data };
        h.media.push(r);
        return { id: r.id, kind: r.kind };
      },
      findMany: async () => [],
    },
    mcpGrant: { findUnique: async ({ where }: Row) => h.grants.find((g) => g.accessHash === where.accessHash) ?? null, update: async () => ({}) },
    mcpClient: { findUnique: async ({ where }: Row) => h.clients.find((c) => c.clientId === where.clientId) ?? null },
    mcpApiKey: { findUnique: async () => null },
    membership: { findFirst: async () => ({ role: h.role, tenant: { kind: "MERCHANT" } }), updateMany: async () => ({ count: 1 }) },
  },
}));
vi.mock("@/lib/storage", async (orig) => ({
  ...(await orig<object>()),
  put: async (pathname: string, body: Buffer, o: Row) => {
    h.puts.push({ pathname, body, type: o.contentType });
    return { url: `https://media.example/${pathname}`, pathname };
  },
}));
vi.mock("@/lib/upload-rules", () => ({
  takeUploadSpace: async () => undefined,
  uploadRuleFor: async (_w: unknown, _p: string, o: Row = {}) => {
    if (o.count !== false) {
      if (h.rule) throw h.rule;
      h.counted++;
    }
    return { types: [], max: 40 * 1024 * 1024 };
  },
}));

import { PUT } from "@/app/api/mcp/file/route";
import { POST } from "@/app/mcp/route";
import { resetRateForTests } from "@/lib/mcp/rate";
import { sha256hex } from "@/lib/mcp/tokens";

const V = "2026-07-28";
const meta = (caps: Row = { extensions: { "io.modelcontextprotocol/files": { upload: {}, download: {} } } }) => ({
  "io.modelcontextprotocol/protocolVersion": V,
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": caps,
});
async function modern(method: string, params: Row = {}, o: { app?: string; caps?: Row } = {}): Promise<{ status: number; body: Row }> {
  const r = await POST(
    new Request("https://gituas.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer gat_${o.app ?? "claude"}_token`,
        "mcp-protocol-version": V, "mcp-method": method, ...(params.name ? { "mcp-name": params.name } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta(o.caps) } }),
    }),
  );
  return { status: r.status, body: await r.json() };
}
async function legacy(method: string, params: Row = {}, app = "claude"): Promise<Row> {
  const r = await POST(new Request("https://gituas.com/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer gat_${app}_token` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  return (await r.json()).result;
}
const send = (url: string, body: Buffer) => PUT(new Request(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-type": "application/octet-stream", "content-length": String(body.length) } }));
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(20)]);
const png = () => sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
const fileOf = (id: string, body: Buffer, over: Row = {}) => ({ id, name: `${id}.bin`, mimeType: "application/octet-stream", size: body.length, ...over });
const call = (files: Row[], state?: string, o: { app?: string; caps?: Row } = {}) => modern("tools/call", { name: "add_chat_files", arguments: { files }, ...(state !== undefined ? { requestState: state } : {}) }, o);

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
  process.env.MCP_ENABLED = "1";
  process.env.MCP_CLAUDE_FILES = "t1";
  delete process.env.MCP_TENANTS;
  h.links.length = h.media.length = h.puts.length = 0;
  h.counted = 0;
  h.rule = null;
  h.role = "OWNER";
  h.clients = [
    { clientId: "claude", redirectUris: ["https://claude.ai/api/mcp/auth_callback"] },
    { clientId: "other", redirectUris: ["http://localhost:7777/callback"] },
    { clientId: "chatgpt", redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"] },
  ];
  h.grants = [["claude", "t1", "u1"], ["claude2", "t2", "u2"], ["mate", "t1", "u3"], ["other", "t1", "u1"], ["chatgpt", "t1", "u1"]].map(([app, tenantId, userId]) => ({
    id: `g_${app}`, clientId: ["claude2", "mate"].includes(app) ? "claude" : app, accessHash: sha256hex(`gat_${app}_token`), userId, tenantId, scopes: "read post reply message", accessExpiresAt: new Date(Date.now() + 3_600_000), revokedAt: null,
  }));
  resetRateForTests();
});

describe("the 2026-07-28 revision", () => {
  it("advertises uploads in server/discover", async () => {
    const { status, body } = await modern("server/discover");
    expect(status).toBe(200);
    expect(body.result.supportedVersions).toContain(V);
    expect(body.result.capabilities.extensions).toEqual({ "io.modelcontextprotocol/files": { upload: {} } });
  });

  it("lists the same tools as the older revision, with the file tool's schema exactly as Anthropic writes it", async () => {
    const now = (await modern("tools/list")).body.result;
    const before = await legacy("tools/list");
    expect(now.cacheScope).toBe("private");
    expect(now.tools.map((t: Row) => t.name)).toEqual(before.tools.map((t: Row) => t.name));
    const not = (t: Row) => t.name !== "add_chat_files";
    // The new revision has no `execution` field (tasks left the core protocol); everything else is the same.
    expect(now.tools.filter(not)).toEqual(before.tools.filter(not).map(({ execution: _gone, ...t }: Row) => t));
    const t = now.tools.find((x: Row) => !not(x));
    expect(Object.keys(t.inputSchema).sort()).toEqual(["properties", "required", "type"]);
    const item = t.inputSchema.properties.files.items;
    expect(item["x-mcp-file"].maxSize).toBe(100 * 1024 * 1024);
    expect(Object.keys(item.properties)).toEqual(["id", "name", "mimeType", "size", "digest"]);
    expect(item.required).toEqual(["id", "mimeType", "size"]);
    expect(t.annotations).toMatchObject({ title: "Add files from the chat", readOnlyHint: false, destructiveHint: true });
    expect(before.tools.find((x: Row) => !not(x)).inputSchema.properties.files.items["x-mcp-file"]).toBeDefined();
  });

  it("answers every other tool as the older revision does", async () => {
    const now = (await modern("tools/call", { name: "list_media", arguments: {} })).body.result;
    const before = await legacy("tools/call", { name: "list_media", arguments: {} });
    expect(now.content).toEqual(before.content);
  });

  it("is not spoken at all while the switch is off", async () => {
    delete process.env.MCP_CLAUDE_FILES;
    expect((await modern("server/discover")).body.result).toBeUndefined();
    expect((await legacy("tools/list")).tools.some((t: Row) => t.name === "add_chat_files")).toBe(false);
    expect((await send("https://gituas.com/api/mcp/file?t=x", mp4)).status).toBe(404);
  });

  it("shows the file tool to Claude in the named workspaces only; ChatGPT keeps its own", async () => {
    for (const [app, has] of [["claude", true], ["claude2", false], ["other", false]] as const) expect((await modern("tools/list", {}, { app })).body.result.tools.some((t: Row) => t.name === "add_chat_files"), app).toBe(has);
    const gpt = (await legacy("tools/list", {}, "chatgpt")).tools.find((t: Row) => t.name === "add_chat_files");
    expect(gpt._meta["openai/fileParams"]).toEqual(["files"]);
    expect(gpt.inputSchema.properties.files.items["x-mcp-file"]).toBeUndefined();
    process.env.MCP_CLAUDE_FILES = "*";
    expect((await modern("tools/list", {}, { app: "claude2" })).body.result.tools.some((t: Row) => t.name === "add_chat_files")).toBe(true);
  });
});

describe("an upload", () => {
  it("goes from the first call through the two files to the media ids, in order", async () => {
    const pic = await png();
    const files = [fileOf("a", pic, { digest: { algorithm: "sha-256", value: createHash("sha256").update(pic).digest("base64url") } }), fileOf("b", mp4)];
    const first = await call(files);
    expect(first.status).toBe(200);
    expect(first.body.result.resultType).toBe("upload_required");
    const { uploads, requestState } = first.body.result;
    expect(uploads.map((u: Row) => u.fileId)).toEqual(["a", "b"]);
    for (const u of uploads) {
      expect(u.url).toMatch(/^https:\/\/gituas\.com\/api\/mcp\/file\?t=/);
      expect(Object.keys(u).sort()).toEqual(["credentials", "fileId", "headers", "url"]);
      expect(u.credentials).toBe("omit");
    }
    expect(h.media).toHaveLength(0);
    expect((await send(uploads[1].url, mp4)).status).toBe(200);
    expect((await send(uploads[0].url, pic)).status).toBe(200);
    expect(h.media).toHaveLength(0);
    const second = await call(files, requestState);
    expect(second.body.result.isError).toBeUndefined();
    expect(h.media.map((m) => [m.tenantId, m.userId, m.kind])).toEqual([["t1", "u1", "image"], ["t1", "u1", "video"]]);
    expect(second.body.result.content[0].text).toContain(h.media[0].id);
    expect(JSON.stringify(second.body)).not.toContain(requestState);
    expect(h.puts.map((p) => p.type).sort()).toEqual(["image/jpeg", "video/mp4"]);
    expect(h.counted).toBe(2);
    // The same requestState a second time runs nothing.
    expect((await call(files, requestState)).body.error.code).toBe(-32602);
    expect(h.media).toHaveLength(2);
  });

  it("keeps each address long enough, and the requestState longer than every address", async () => {
    await call([fileOf("a", mp4)]);
    const [file, state] = h.links;
    expect(file.expiresAt.getTime() - Date.now()).toBeGreaterThan(20 * 60_000);
    expect(state.expiresAt.getTime()).toBeGreaterThan(file.expiresAt.getTime() + 60_000);
    h.links.length = 0;
    await call([fileOf("a", mp4), fileOf("b", mp4)]);
    expect(h.links[0].expiresAt.getTime() - Date.now()).toBeGreaterThan(75 * 60_000);
  });

  it("refuses a second call with other arguments, another person, or a made-up state", async () => {
    const files = [fileOf("a", mp4)];
    const { uploads, requestState } = (await call(files)).body.result;
    await send(uploads[0].url, mp4);
    expect((await call([{ ...files[0], name: "other.mp4" }], requestState)).body.error.code).toBe(-32602);
    expect((await call(files, requestState, { app: "mate" })).body.error.code).toBe(-32602);
    expect((await call(files, "nonsense")).body.error.code).toBe(-32602);
    expect(h.media).toHaveLength(0);
    // Member order does not matter.
    const { id, ...rest } = files[0];
    expect((await call([{ ...rest, id }], requestState)).body.result.content[0].text).toContain("ready to post");
  });

  it("says why when the file never came, was damaged or is no picture or video", async () => {
    const page = Buffer.from("<html><body>hello there</body></html>");
    for (const [file, body, why] of [
      [fileOf("a", mp4), null, "did not arrive"],
      [fileOf("a", mp4, { digest: { algorithm: "sha-256", value: "wrong" } }), mp4, "damaged"],
      [fileOf("a", page, { mimeType: "image/png" }), page, "not a JPEG"],
    ] as const) {
      const { uploads, requestState } = (await call([file])).body.result;
      if (body) expect((await send(uploads[0].url, body)).status).toBe(200);
      const r = (await call([file], requestState)).body.result;
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain(why);
    }
    expect(h.puts).toHaveLength(0);
    expect(h.media).toHaveLength(0);
  });

  it("takes one write per address, of the declared size, and nothing for a made-up address", async () => {
    const { uploads } = (await call([fileOf("a", mp4)])).body.result;
    expect((await send(uploads[0].url, Buffer.concat([mp4, mp4]))).status).toBe(400);
    expect((await send(uploads[0].url, mp4)).status).toBe(200);
    expect((await send(uploads[0].url, mp4)).status).toBe(403);
    expect((await send("https://gituas.com/api/mcp/file?t=abc", mp4)).status).toBe(403);
    expect(h.puts).toHaveLength(1);
  });

  it("refuses before any address is made: size, empty file, twin ids, the day's uploads, the permission to post", async () => {
    const text = async (files: Row[]) => (await call(files)).body.result;
    expect((await text([fileOf("a", mp4, { size: 41 * 1024 * 1024 })])).content[0].text).toContain("40 MB");
    expect((await text([fileOf("a", mp4, { size: 0 })])).isError).toBe(true);
    expect((await text([fileOf("a", mp4), fileOf("a", mp4)])).isError).toBe(true);
    h.rule = new Error("Too many uploads today");
    expect((await text([fileOf("a", mp4)])).content[0].text).toContain("number of uploads for today");
    h.rule = null;
    h.grants[0].scopes = "read reply";
    const noPost = (await call([fileOf("a", mp4)])).body;
    expect(noPost.result?.resultType).not.toBe("upload_required");
    expect((await modern("tools/list")).body.result.tools.some((t: Row) => t.name === "add_chat_files")).toBe(false);
    expect(h.links).toHaveLength(0);
  });

  it("tells an app that cannot upload, in the form of each revision", async () => {
    const r = await call([fileOf("a", mp4)], undefined, { caps: {} });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: -32021, data: { requiredCapabilities: { extensions: { "io.modelcontextprotocol/files": { upload: {} } } } } });
    expect((await call([fileOf("a", mp4)], undefined, { caps: { extensions: { "io.modelcontextprotocol/files": { upload: {}, revision: "9" } } } })).body.error.code).toBe(-32021);
    const old = await legacy("tools/call", { name: "add_chat_files", arguments: { files: [fileOf("a", mp4)] } });
    expect(old.isError).toBe(true);
    expect(old.content[0].text).toContain("get_upload_link");
    expect(h.links).toHaveLength(0);
  });
});
