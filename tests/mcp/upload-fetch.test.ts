import vm from "node:vm";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// "Choose from ChatGPT files" in the in-chat upload box: the box hands the temporary address of a ChatGPT file to POST /api/mcp/upload
// (step "fetch"), which reads it with the same guarded steps as add_chat_files. The network, storage and database are replaced; the link
// code, the address checks and the route are real. The box's own script runs in a small fake page, with and without ChatGPT's bridge.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  links: [] as Row[],
  media: [] as Row[],
  members: [] as Row[],
  puts: [] as Row[],
  dels: [] as string[],
  max: 40 * 1024 * 1024,
  seq: 0,
  transport: null as null | ((url: URL) => Promise<unknown>),
}));

vi.mock("@/lib/db", () => ({
  db: {
    mcpLink: {
      count: async ({ where }: { where: Row }) => h.links.filter((l) => l.tenantId === where.tenantId && l.purpose === where.purpose && l.createdAt > where.createdAt.gt).length,
      create: async ({ data }: { data: Row }) => {
        h.links.push({ id: `l${++h.seq}`, usedAt: null, createdAt: new Date(), ...data });
      },
      findUnique: async ({ where }: { where: Row }) => h.links.find((l) => l.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = h.links.filter((l) => l.id === where.id && !l.usedAt && (!where.expiresAt || l.expiresAt > where.expiresAt.gt));
        for (const l of hit) Object.assign(l, data);
        return { count: hit.length };
      },
    },
    mcpMedia: {
      create: async ({ data }: { data: Row }) => {
        const r = { id: `m${++h.seq}`, ...data };
        h.media.push(r);
        return r;
      },
    },
    membership: { findFirst: async ({ where }: { where: Row }) => h.members.find((m) => m.userId === where.userId && m.tenantId === where.tenantId) ?? null },
  },
}));
vi.mock("@/lib/storage", async (orig) => ({
  ...(await orig<object>()),
  withRandomSuffix: (p: string) => p.replace(/(\.\w+)$/, "-rand$1"),
  put: async (pathname: string, body: Buffer, o: Row) => {
    h.puts.push({ pathname, size: body.length, type: o.contentType });
    return { url: `https://media.example/${pathname}`, pathname };
  },
  del: async (p: string) => void h.dels.push(p),
}));
vi.mock("@/lib/upload-rules", () => ({
  takeUploadSpace: async () => undefined,
  uploadRuleFor: async () => ({ types: [], max: h.max }),
}));
// Only the network is replaced: the address checks (checkUrl) stay the real ones.
vi.mock("@/lib/web/read-page", async (orig) => ({
  ...(await orig<object>()),
  nodeTransport: (url: URL) => h.transport!(url),
}));

import { POST as uploadRoute } from "@/app/api/mcp/upload/route";
import { createLink, peekLink } from "@/lib/mcp/links";
import { uploadAppHtml } from "@/lib/mcp/upload-app";

const ok = (body: Buffer) => ({ status: 200, headers: {}, body, cut: false });
const png = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#16846e" } }).png().toBuffer();
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(12)]);
const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;
const mk = async (kind = "image") => tokenOf((await createLink({ purpose: "upload", userId: "u1", tenantId: "t1", payload: { kind } })).url);
const post = (body: unknown) => uploadRoute(new Request("http://x/api/mcp/upload", { method: "POST", body: JSON.stringify(body) })) as unknown as Promise<Response>;
const fetchStep = (t: string, url: string) => post({ t, step: "fetch", url });
const GOOD = "https://files.example.com/file_1?sig=secret";

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  h.links.length = h.media.length = h.puts.length = h.dels.length = 0;
  h.members.length = 0;
  h.members.push({ userId: "u1", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
  h.max = 40 * 1024 * 1024;
  h.transport = vi.fn(async () => ok(await png())) as never;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("POST /api/mcp/upload, step fetch", () => {
  it("stores a ChatGPT file as a picture of this workspace, uses the link up once, and is readable from any origin", async () => {
    const t = await mk("image");
    const r = await fetchStep(t, GOOD);
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const { mediaId, kind } = await r.json();
    expect(kind).toBe("image");
    expect(h.media.find((x) => x.id === mediaId)).toMatchObject({ tenantId: "t1", userId: "u1", kind: "image" });
    expect(h.puts).toEqual([expect.objectContaining({ type: "image/jpeg", pathname: "merchant/t1/mcp/image-rand.jpg" })]);
    const second = await fetchStep(t, GOOD);
    expect(second.status).toBe(410);
    expect(h.puts).toHaveLength(1);
  });

  it("takes a video through a video link, and refuses a file of the other kind without using the link up", async () => {
    h.transport = vi.fn(async () => ok(mp4)) as never;
    expect((await fetchStep(await mk("video"), GOOD)).status).toBe(200);
    expect(h.media[0]).toMatchObject({ kind: "video" });
    const t = await mk("image");
    const wrong = await fetchStep(t, GOOD);
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toBe("File type not allowed");
    expect((await peekLink(t, "upload")).ok).toBe(true);
  });

  it("still rejects private, loopback, plain-http and non-http addresses, without fetching anything", async () => {
    const t = await mk("image");
    for (const bad of ["https://127.0.0.1/x.png", "https://10.0.0.5/x.png", "https://169.254.169.254/latest/meta-data", "https://localhost/x.png", "http://files.example.com/x.png", "file:///etc/passwd", "ftp://files.example.com/x", "not an address"]) {
      const r = await fetchStep(t, bad);
      expect(r.status, bad).toBe(400);
    }
    expect(h.transport).not.toHaveBeenCalled();
    expect(h.puts).toHaveLength(0);
    expect((await peekLink(t, "upload")).ok).toBe(true);
  });

  it("refuses a redirect to a private address (every hop is checked)", async () => {
    h.transport = vi.fn(async () => ({ status: 302, headers: { location: "https://192.168.1.1/secret" }, body: Buffer.alloc(0), cut: false })) as never;
    const t = await mk("image");
    expect((await fetchStep(t, GOOD)).status).toBe(400);
    expect(h.transport).toHaveBeenCalledTimes(1);
    expect(h.puts).toHaveLength(0);
  });

  it("answers in plain words and keeps the link when the address does not open, the bytes are no picture, or the file is too large", async () => {
    const t = await mk("image");
    h.transport = vi.fn(async () => ({ status: 404, headers: {}, body: Buffer.alloc(0), cut: false })) as never;
    expect((await fetchStep(t, GOOD)).status).toBe(400);
    h.transport = vi.fn(async () => ok(Buffer.from("<html>not a picture at all</html>"))) as never;
    const nope = await fetchStep(t, GOOD);
    expect(nope.status).toBe(400);
    expect((await nope.json()).error).toMatch(/not a JPEG, PNG or WebP/);
    h.transport = vi.fn(async () => ok(await png())) as never;
    h.max = 10;
    const big = await fetchStep(t, GOOD);
    expect(big.status).toBe(400);
    expect((await big.json()).error).toBe("File too large");
    expect(h.puts).toHaveLength(0);
    h.max = 40 * 1024 * 1024;
    expect((await fetchStep(t, GOOD)).status).toBe(200);
  });

  it("needs a valid link, a workspace that may publish, and an address", async () => {
    expect((await fetchStep("garbage", GOOD)).status).toBe(400);
    const t = await mk("image");
    expect((await post({ t, step: "fetch" })).status).toBe(400);
    expect((await post({ t, step: "fetch", url: 5 })).status).toBe(400);
    h.members[0].role = "VIEWER";
    expect((await fetchStep(t, GOOD)).status).toBe(403);
    expect(h.transport).not.toHaveBeenCalled();
  });

  it("does not remove the presign and complete steps", async () => {
    const t = await mk("image");
    expect((await post({ t, step: "presign", contentType: "text/plain", size: 10 })).status).toBe(400);
    expect((await post({ t, step: "other" })).status).toBe(400);
  });
});

describe("the upload box and ChatGPT's file library", () => {
  const html = uploadAppHtml("https://gituas.com");
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1];

  /** Runs the box's own script in a small fake page; returns what it touched. */
  function boot(openai?: Row) {
    const els = new Map<string, Row>();
    const el = (id: string) => {
      if (!els.has(id)) els.set(id, { id, hidden: false, disabled: false, textContent: "", className: "", style: {}, value: "", accept: "", offsetWidth: 100, getBoundingClientRect: () => ({ height: 50 }), click() {} });
      return els.get(id)!;
    };
    const posted: Row[] = [];
    const listeners: Record<string, (e: Row) => void> = {};
    const fetchMock = vi.fn(async (_url: string, _init: Row) => ({ status: 200, json: async () => ({ mediaId: "m9", kind: "image" }) }));
    const window: Row = { parent: { postMessage: (m: Row) => posted.push(m) }, addEventListener: (n: string, f: (e: Row) => void) => (listeners[n] = f) };
    if (openai) window.openai = openai;
    vm.runInNewContext(script, {
      window,
      document: { getElementById: el, documentElement: {} },
      navigator: { language: "en" },
      ResizeObserver: class {
        observe() {}
      },
      XMLHttpRequest: class {},
      fetch: fetchMock,
      setTimeout: () => 0,
      encodeURIComponent,
    });
    const toolResult = () => listeners.message({ data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { _meta: { "gituas/upload": { t: "TOKEN", kind: "image" } } } } });
    return { el, posted, fetchMock, toolResult, window };
  }
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it("has the button hidden in the markup, and the picker only behind a feature check", () => {
    expect(html).toMatch(/<button class="quiet" id="gpt" hidden><\/button>/);
    expect(html).toContain(`function hasLibrary(){var o=window.openai;return !!(o&&typeof o.selectFiles==="function"&&typeof o.getFileDownloadUrl==="function")}`);
    // The picker calls live in exactly one function, whose first statement is the feature check; the button is wired to that function only.
    expect(html.match(/\.selectFiles\(/g)).toHaveLength(1);
    expect(html.match(/\.getFileDownloadUrl\(/g)).toHaveLength(1);
    expect(html).toContain("function chooseFromChatGpt(){\n    if(!t||!hasLibrary())return;");
    expect(html).toContain('$("gpt").onclick=chooseFromChatGpt;');
    // Every reference to the bridge is in the result reader or the feature check.
    const refs = [...script.matchAll(/window\.openai/g)].length;
    expect(refs).toBe(4); // a comment, the result reader, the feature check, and the picker (after its own check)
    expect(html).toContain("Choose from ChatGPT files");
    expect(html).toContain("لە فایلەکانی ChatGPT هەڵبژێرە");
    expect(html).toContain("اختر من ملفات ChatGPT");
  });

  it("shows no ChatGPT button where there is no window.openai (Claude, other MCP Apps hosts), and the device picker still works", () => {
    const b = boot();
    b.toolResult();
    expect(b.el("gpt").hidden).toBe(true);
    expect(b.el("pick").hidden).toBe(false);
    expect(b.el("pick").disabled).toBe(false);
    b.el("gpt").onclick();
    expect(b.fetchMock).not.toHaveBeenCalled();
  });

  it("shows no button when the bridge has no file library", () => {
    const b = boot({ toolResponseMetadata: undefined });
    expect(b.el("gpt").hidden).toBe(true);
  });

  it("with the library: picks a file, asks ChatGPT for its address, has Gituas fetch it, and tells the chat the media id", async () => {
    const selectFiles = vi.fn(async () => [{ fileId: "file_abc", name: "made.png" }]);
    const getFileDownloadUrl = vi.fn(async (_a: Row) => ({ downloadUrl: "https://files.example.com/x?sig=1" }));
    const b = boot({ selectFiles, getFileDownloadUrl });
    expect(b.el("gpt").hidden).toBe(false);
    expect(b.el("gpt").textContent).toBe("Choose from ChatGPT files");
    expect(b.el("gpt").disabled).toBe(true); // not before the link's token has arrived
    b.toolResult();
    expect(b.el("gpt").disabled).toBe(false);
    b.el("gpt").onclick();
    await settle();
    expect(selectFiles).toHaveBeenCalledTimes(1);
    expect(getFileDownloadUrl).toHaveBeenCalledWith({ fileId: "file_abc" });
    expect(b.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = b.fetchMock.mock.calls[0];
    expect(url).toBe("https://gituas.com/api/mcp/upload");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ t: "TOKEN", step: "fetch", url: "https://files.example.com/x?sig=1" });
    expect(b.el("msg").textContent).toContain("m9");
    expect(b.el("gpt").hidden).toBe(true);
    expect(b.el("pick").hidden).toBe(true);
    const said = b.posted.find((m) => m.method === "ui/message");
    expect(said?.params.content[0].text).toBe("I uploaded the file to Gituas. Media id: m9");
    expect(b.posted.some((m) => m.method === "ui/update-model-context")).toBe(true);
  });

  it("sends nothing when the person closes the picker, and lets them try again when the server refuses", async () => {
    const empty = boot({ selectFiles: async () => [], getFileDownloadUrl: vi.fn() });
    empty.toolResult();
    empty.el("gpt").onclick();
    await settle();
    expect(empty.fetchMock).not.toHaveBeenCalled();
    expect(empty.el("gpt").disabled).toBe(false);

    const b = boot({ selectFiles: async () => [{ fileId: "f" }], getFileDownloadUrl: async () => "https://files.example.com/y" });
    b.fetchMock.mockResolvedValueOnce({ status: 400, json: async () => ({ error: "The file could not be copied." }) } as never);
    b.toolResult();
    b.el("gpt").onclick();
    await settle();
    expect(b.el("msg").textContent).toBe("The file could not be copied.");
    expect(b.el("gpt").disabled).toBe(false);
    expect(b.el("pick").disabled).toBe(false);
    expect(b.posted.some((m) => m.method === "ui/message")).toBe(false);
  });
});
