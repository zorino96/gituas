import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// add_chat_files: a picture or video of the ChatGPT conversation goes straight into the workspace. The address comes from the caller, so the
// refusals matter as much as the happy path. Storage, the database and the network are replaced; the address checks are the real ones.

const h = vi.hoisted(() => ({ puts: [] as any[], rows: [] as any[], dels: [] as string[], max: 40 * 1024 * 1024, rule: null as Error | null, space: null as Error | null, dbDown: false }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpMedia: {
      create: async ({ data }: any) => {
        if (h.dbDown) throw new Error("down");
        h.rows.push(data);
        return { id: `m${h.rows.length}` };
      },
    },
  },
}));
vi.mock("@/lib/storage", async (orig) => ({
  ...(await orig<object>()),
  put: async (pathname: string, body: Buffer, o: any) => {
    h.puts.push({ pathname, body, type: o.contentType });
    return { url: `https://media.example/${pathname}`, pathname };
  },
  del: async (p: string) => void h.dels.push(p),
}));
vi.mock("@/lib/upload-rules", () => ({
  takeUploadSpace: async () => {
    if (h.space) throw h.space;
  },
  uploadRuleFor: async () => {
    if (h.rule) throw h.rule;
    return { types: [], max: h.max };
  },
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer, handleMcp, toolsFor } from "@/lib/mcp/server";
import { chatFilesTool, NO_FILE_SENTENCE, sortOf } from "@/lib/mcp/tools/chat-files";
import { OPENAI_REFRESH_HINT, uploadLinkHint, uploadLinkLead } from "@/lib/mcp/file-hints";
import type { RawResponse } from "@/lib/web/read-page";

const auth = (over: object = {}) => ({ kind: "oauth", id: "i", userId: "u1", tenantId: "t1", scopes: ["read", "post"], role: "OWNER", client: "openai", ...over }) as never;
const ok = (body: Buffer): RawResponse => ({ status: 200, headers: {}, body, cut: false });
const file = (n = 1, url = `https://files.example.com/${n}?sig=secret`) => ({ download_url: url, file_id: `file_${n}` });
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(20)]);
const picture = (format: "jpeg" | "png" | "webp") => sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).toFormat(format).toBuffer();
const run = (files: unknown, answer: (url: URL) => RawResponse | Promise<RawResponse>, over: object = {}) => {
  const transport = vi.fn(async (url: URL) => answer(url));
  return chatFilesTool({ transport, now: Date.now }).run({ files }, { auth: auth(over) }).then((r) => ({ ...r, transport }));
};

beforeEach(() => {
  h.puts.length = h.rows.length = h.dels.length = 0;
  h.max = 40 * 1024 * 1024;
  h.rule = null;
  h.dbDown = false;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("the listing", () => {
  const list = async (client: string) => {
    const server = buildServer(auth({ client }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "scan", version: "1" });
    await Promise.all([server.connect(b), c.connect(a)]);
    return { tools: (await c.listTools()).tools as any[], instructions: c.getInstructions() ?? "" };
  };

  it("has the exact file shape ChatGPT requires", async () => {
    const { tools, instructions } = await list("openai");
    const t = tools.find((x) => x.name === "add_chat_files");
    expect(t._meta["openai/fileParams"]).toEqual(["files"]);
    expect(t._meta.securitySchemes).toEqual([{ type: "oauth2", scopes: ["post"] }]);
    const items = t.inputSchema.properties.files.items;
    expect(Object.keys(items.properties).sort()).toEqual(["download_url", "file_id", "file_name", "mime_type"]);
    for (const p of Object.values<any>(items.properties)) expect(p.type).toBe("string");
    expect([...items.required].sort()).toEqual(["download_url", "file_id"]);
    expect(t.description).not.toMatch(/\byou(r)?\b|tell the user|ask the user/i);
    expect(instructions).toContain("add_chat_files before posting");
  });

  it("serves the in-chat upload box as an MCP Apps resource that may only talk to gituas.com", async () => {
    const server = buildServer(auth({ client: "other" }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "scan", version: "1" });
    await Promise.all([server.connect(b), c.connect(a)]);
    const listed = (await c.listTools()).tools.find((x) => x.name === "get_upload_link") as any;
    const uri = listed._meta.ui.resourceUri;
    const r = (await c.readResource({ uri })).contents[0] as any;
    expect(r.mimeType).toBe("text/html;profile=mcp-app");
    expect(r._meta.ui.csp.connectDomains).toEqual(["https://gituas.com"]);
    expect(r.text).toContain("ui/initialize");
    expect(r.text).toContain("/api/mcp/upload?t=");
    // No outside script or style: the strict default rules of every host allow it.
    expect(r.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=/i);
  });

  it("lists add_chat_files first for ChatGPT and names it in get_upload_link, where other apps read the address tool instead", async () => {
    const gpt = await list("openai");
    expect(gpt.tools[0].name).toBe("add_chat_files");
    expect(gpt.tools.find((x) => x.name === "get_upload_link").description).toContain("add_chat_files");
    expect(gpt.tools.find((x) => x.name === "get_upload_link").description).not.toContain("Videos reach");
    expect(gpt.tools[0].description.startsWith("The way a picture or video of the current ChatGPT conversation, attached by the user or generated in it, reaches Gituas.")).toBe(true);
    expect(gpt.tools[0].inputSchema.properties.files.description).toContain("The file object ChatGPT supplies");
    const other = (await list("other")).tools.find((x) => x.name === "get_upload_link");
    expect(other.description).toContain("A file with a public https address does not need this link.");
    expect(other.description).not.toMatch(/add_chat_files|Videos reach/);
    for (const t of gpt.tools) expect(t.description, t.name).not.toMatch(/\byou(r)?\b|tell the user|ask the user/i);
  });

  it("tells ChatGPT to try add_chat_files twice, keeps the file rule first, and says how a picture made with code is passed", async () => {
    const { instructions } = await list("openai");
    expect(instructions.startsWith("add_chat_files before posting")).toBe(true);
    expect(instructions).toContain("Try add_chat_files twice before get_upload_link.");
    expect(instructions).toContain("/mnt/data");
    expect(instructions).toContain("the last step, not the first");
    expect(instructions.indexOf("Call list_accounts first")).toBeGreaterThan(instructions.indexOf("add_chat_files before posting"));
    expect((await list("other")).instructions).not.toContain("/mnt/data");
  });

  it("is hidden from every other app, whose instructions do not name it", async () => {
    const { tools, instructions } = await list("other");
    expect(tools.some((x) => x.name === "add_chat_files")).toBe(false);
    expect(instructions).not.toContain("add_chat_files");
    expect(toolsFor(auth({ scopes: ["read"] })).some((x) => x.name === "add_chat_files")).toBe(false);
  });
});

describe("storing", () => {
  it("keeps the order, stores pictures as JPEG and gives media ids", async () => {
    const png = await picture("png");
    const r = await run([file(1), file(2)], (u) => ok(u.pathname === "/1" ? png : mp4));
    expect(r.isError).toBeUndefined();
    expect(h.puts.map((p) => p.type)).toEqual(["image/jpeg", "video/mp4"]);
    expect(h.puts[0].pathname).toMatch(/^merchant\/t1\/mcp\/image-\w{30}\.jpg$/);
    const px = await sharp(h.puts[0].body).raw().toBuffer();
    expect(px[0]).toBeGreaterThan(250); // the see-through part is white, not black
    expect(h.rows.map((x) => [x.tenantId, x.userId, x.kind])).toEqual([["t1", "u1", "image"], ["t1", "u1", "video"]]);
    expect(r.text).toContain('"id":"m1"');
    expect(r.text).toContain('"id":"m2"');
    expect(r.text).not.toContain("sig=secret");
  });

  it("follows a redirect to another public https address", async () => {
    const jpg = await picture("jpeg");
    const r = await run([file()], (u) => (u.hostname === "files.example.com" ? { status: 302, headers: { location: "https://cdn.example.com/a" }, body: Buffer.alloc(0), cut: false } : ok(jpg)));
    expect(r.isError).toBeUndefined();
    expect(r.transport).toHaveBeenCalledTimes(2);
  });
});

describe("refusing", () => {
  it("never opens a private, plain-http or odd address", async () => {
    for (const url of ["http://files.example.com/1", "https://127.0.0.1/x", "https://169.254.169.254/latest", "https://localhost/x", "https://[::1]/x", "https://u:p@files.example.com/x", "file:///etc/passwd"]) {
      const r = await run([file(1, url)], () => ok(mp4));
      expect(r.isError, url).toBe(true);
      expect(r.transport, url).not.toHaveBeenCalled();
    }
  });

  it("does not follow a redirect to a private or plain-http address", async () => {
    for (const location of ["https://10.0.0.1/x", "http://cdn.example.com/x"]) {
      const r = await run([file()], () => ({ status: 302, headers: { location }, body: Buffer.alloc(0), cut: false }));
      expect(r.isError).toBe(true);
      expect(r.transport).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses a page dressed as a picture, a cut file, an expired address and a file over the plan's size", async () => {
    expect((await run([{ ...file(), mime_type: "image/png" }], () => ok(Buffer.from("<html><body>hello</body></html>")))).text).toContain("not a JPEG");
    expect((await run([file()], () => ({ ...ok(mp4), cut: true }))).text).toContain("too large");
    expect((await run([file()], () => ({ ...ok(mp4), status: 403 }))).text).toContain("did not open");
    h.max = 10;
    expect((await run([file()], () => ok(mp4))).isError).toBe(true);
    expect(h.puts).toHaveLength(0);
  });

  it("says which files were stored when a later one fails", async () => {
    const r = await run([file(1), file(2)], (u) => ok(u.pathname === "/1" ? mp4 : Buffer.alloc(40)));
    expect(r.isError).toBe(true);
    expect(r.text).toContain("File 2 of 2");
    expect(r.text).toContain('"id":"m1"');
  });

  it("holds to the role and the day's uploads, and leaves no stray file behind", async () => {
    expect((await run([file()], () => ok(mp4), { role: "VIEWER" })).isError).toBe(true);
    h.space = new Error("Monthly upload space used up");
    expect((await run([file()], () => ok(mp4))).text).toContain("upload space for this month");
    h.space = null;
    h.rule = new Error("Too many uploads today");
    expect((await run([file()], () => ok(mp4))).text).toContain("number of uploads for today");
    h.rule = null;
    h.dbDown = true;
    expect((await run([file()], () => ok(mp4))).isError).toBe(true);
    expect(h.dels).toEqual([h.puts[0].pathname]);
  });

  it("takes 1 to 10 files", async () => {
    expect((await run([], () => ok(mp4))).isError).toBe(true);
    expect((await run(Array.from({ length: 11 }, (_, i) => file(i)), () => ok(mp4))).isError).toBe(true);
  });

  it("answers a call with no usable file with the one retry sentence, which holds no address", async () => {
    for (const files of [undefined, null, [], "", "   ", 5, {}, [{ file_id: "x" }], [{ download_url: 7, file_id: "x" }]]) {
      const r = await run(files, () => ok(mp4));
      expect(r.isError, JSON.stringify(files)).toBe(true);
      expect(r.text, JSON.stringify(files)).toBe(NO_FILE_SENTENCE);
      expect(r.transport).not.toHaveBeenCalled();
    }
    expect(NO_FILE_SENTENCE).toBe(
      "No file reached this tool. Call add_chat_files again with the same picture or video of this conversation (ChatGPT supplies the file; do not type an address). If it fails a second time, call get_upload_link.",
    );
    expect(NO_FILE_SENTENCE).not.toMatch(/https?:/);
  });

  it("also reaches the retry sentence through the protocol, whose own argument check would otherwise answer first", async () => {
    const server = buildServer(auth());
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "scan", version: "1" });
    await Promise.all([server.connect(b), c.connect(a)]);
    for (const args of [{}, { files: [] }, { files: "" }, { files: "https://files.example.com/1" }, { files: file(1) }, { files: [{ file_id: "x" }] }]) {
      const r = (await c.callTool({ name: "add_chat_files", arguments: args })) as any;
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.content[0].text, JSON.stringify(args)).toBe(NO_FILE_SENTENCE);
    }
    // A well-formed list still reaches the copy step (here it is refused for another reason than a missing file).
    const good = (await c.callTool({ name: "add_chat_files", arguments: { files: [file(1)] } })) as any;
    expect(good.content[0].text).not.toBe(NO_FILE_SENTENCE);
  });

  it("takes a single file object or a bare address as a list of one", async () => {
    const jpg = await picture("jpeg");
    const one = await run(file(1), () => ok(jpg));
    expect(one.isError).toBeUndefined();
    expect(h.rows).toHaveLength(1);
    const bare = await run("https://files.example.com/9?sig=secret", () => ok(jpg));
    expect(bare.isError).toBeUndefined();
    expect(h.rows).toHaveLength(2);
    // A bare address goes through the same public-address checks.
    const bad = await run("http://127.0.0.1/x", () => ok(jpg));
    expect(bad.isError).toBe(true);
    expect(bad.transport).not.toHaveBeenCalled();
  });
});

describe("the log line of a tools/list", () => {
  const rpc = (body: object, headers: Record<string, string> = {}) =>
    new Request("https://gituas.com/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
  const listCall = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

  it("names the grant and whether add_chat_files is offered, for ChatGPT only, and no token", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await handleMcp(rpc(listCall), auth({ id: "grant-1" }));
    expect(info).toHaveBeenCalledWith("mcp tools/list client=openai grant=grant-1 add_chat_files=yes");
    await handleMcp(rpc(listCall), auth({ id: "grant-2", scopes: ["read"] }));
    expect(info).toHaveBeenCalledWith("mcp tools/list client=openai grant=grant-2 add_chat_files=no");
    info.mockClear();
    await handleMcp(rpc(listCall), auth({ id: "grant-3", client: undefined }));
    expect(info).not.toHaveBeenCalled();
  });

  it("flags a caller with a ChatGPT-like user agent that was not told apart as ChatGPT", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await handleMcp(rpc(listCall, { "user-agent": "openai-mcp/1.0" }), auth({ id: "grant-4", client: undefined }));
    expect(warn).toHaveBeenCalledWith("mcp tools/list client=none user-agent=chatgpt-like grant=grant-4");
    warn.mockClear();
    await handleMcp(rpc(listCall, { "user-agent": "curl/8" }), auth({ id: "grant-5", client: undefined }));
    expect(warn.mock.calls.some((c) => String(c[0]).includes("chatgpt-like"))).toBe(false);
  });
});

it("tells the types apart by their bytes", async () => {
  expect(sortOf(await picture("webp"))?.ext).toBe("webp");
  expect(sortOf(Buffer.from("\0\0\0\x18ftypheic0000", "latin1"))).toBeNull();
  expect(sortOf(Buffer.alloc(4))).toBeNull();
});

// The in-app golden cases (tests/golden/cases.ts) replay the Gituas chat, not ChatGPT, so the ChatGPT order "add_chat_files before get_upload_link" is pinned here.
describe("ChatGPT is steered to add_chat_files before the upload link", () => {
  it("puts the refresh step and the use of add_chat_files BEFORE the result of get_upload_link, for ChatGPT only", () => {
    const lead = uploadLinkLead({ client: "openai" });
    expect(lead.startsWith(OPENAI_REFRESH_HINT)).toBe(true);
    expect(lead).toContain("If add_chat_files is among your tools, use it for this file instead of this link.");
    expect(lead.endsWith("\n")).toBe(true);
    expect(uploadLinkHint({ client: "openai" })).toBe("");
    expect(uploadLinkLead({ client: undefined })).toBe("");
    expect(uploadLinkHint({ client: undefined })).toBe("");
  });

  it("lists add_chat_files before every other tool and the instructions name it before the upload link", async () => {
    const server = buildServer(auth());
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "scan", version: "1" });
    await Promise.all([server.connect(b), c.connect(a)]);
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names[0]).toBe("add_chat_files");
    expect(names.indexOf("add_chat_files")).toBeLessThan(names.indexOf("get_upload_link"));
    const text = c.getInstructions() ?? "";
    expect(text.indexOf("add_chat_files")).toBeLessThan(text.indexOf("get_upload_link"));
  });
});
