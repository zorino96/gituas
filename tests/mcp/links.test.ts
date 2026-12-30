import { beforeEach, describe, expect, it, vi } from "vitest";

// Personal links (E8): one use, 15 minutes, bound to person + workspace + purpose; the connect and upload tools; the upload route.
// The database and storage are replaced by small in-memory fakes; the link code, the shared upload rules and the route are real.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  links: [] as Row[],
  media: [] as Row[],
  members: [] as Row[],
  usage: { cap: 2 as number | null, have: { META_FACEBOOK: 0, META_INSTAGRAM: 0, TIKTOK: 0, YOUTUBE: 0 } as Record<string, number> },
  ai: 0.08,
  daily: 1, space: true,
  stored: null as null | { size: number; contentType: string },
  presigned: [] as string[],
  puts: [] as Row[],
  seq: 0,
}));

// The write tools (E7) have their own test file and pull in the whole app; the server only needs their list here.
vi.mock("@/lib/mcp/tools/writes", () => ({ writeTools: [] }));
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
    store: { findFirst: vi.fn() },
    tenant: { findUnique: vi.fn() },
  },
}));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/ai/slots", () => ({ takeDaily: async () => h.daily, takeMonthly: async () => h.space }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ aiUsd: h.ai }) }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => h.usage }));
vi.mock("@/lib/storage", () => ({
  withRandomSuffix: (p: string) => p.replace(/(\.\w+)$/, "-rand$1"),
  presignPut: async (key: string) => {
    h.presigned.push(key);
    return `https://r2.example/put/${key}`;
  },
  publicUrl: (p: string) => `https://media.example/${p}`,
  head: async () => {
    if (!h.stored) throw new Error("nf");
    return h.stored;
  },
  put: async (pathname: string, body: Buffer, o: Row) => {
    h.puts.push({ pathname, size: body.length, type: o.contentType });
    return { url: `https://media.example/${pathname}`, pathname };
  },
  del: async () => undefined,
}));

import { OPTIONS as uploadOptions, POST as uploadRoute, PUT as uploadPut } from "@/app/api/mcp/upload/route";
import type { McpAuth } from "@/lib/mcp/auth";
import { consumeLink, createLink, LINK_TTL_MS, LINKS_PER_HOUR, linkTokenWellFormed, peekLink } from "@/lib/mcp/links";
import { db } from "@/lib/db";
import { linkTools } from "@/lib/mcp/tools/links";
import { mcpTools } from "@/lib/mcp/tools";
import { readTools } from "@/lib/mcp/tools/reads";
import { instructionsFor, toolsFor } from "@/lib/mcp/server";
import { isGeminiClient } from "@/lib/mcp/client-trust";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post"], ...o });
const tool = (n: string) => linkTools.find((t) => t.name === n)!;
const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;
const linkIn = (text: string) => /https:\/\/gituas\.com\/mcp-link\/\w+\?t=[\w.-]+/.exec(text)![0];
const post = (body: unknown) =>
  uploadRoute(new Request("http://x/api/mcp/upload", { method: "POST", body: JSON.stringify(body) })) as unknown as Promise<{ status: number; json: () => Promise<any> }>;

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  h.links.length = 0;
  h.media.length = 0;
  h.presigned.length = 0;
  h.puts.length = 0;
  h.members.length = 0;
  h.members.push({ userId: "u1", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
  h.usage = { cap: 2, have: { META_FACEBOOK: 0, META_INSTAGRAM: 0, TIKTOK: 0, YOUTUBE: 0 } };
  h.ai = 0.08;
  h.daily = 1;
  h.stored = null;
});

describe("links", () => {
  it("works once, then says used", async () => {
    const { url } = await createLink({ purpose: "upload", userId: "u1", tenantId: "t1" });
    const t = tokenOf(url);
    expect((await consumeLink(t, "upload")).ok).toBe(true);
    expect(await consumeLink(t, "upload")).toEqual({ ok: false, reason: "used" });
  });

  it("only one of two parallel uses wins", async () => {
    const { url } = await createLink({ purpose: "upload", userId: "u1", tenantId: "t1" });
    const t = tokenOf(url);
    const r = await Promise.all([consumeLink(t, "upload"), consumeLink(t, "upload")]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
  });

  it("expires after 15 minutes", async () => {
    const now = new Date();
    const { url } = await createLink({ purpose: "connect", userId: "u1", tenantId: "t1" }, now);
    const t = tokenOf(url);
    expect((await peekLink(t, "connect", {}, new Date(now.getTime() + LINK_TTL_MS - 1000))).ok).toBe(true);
    expect(await peekLink(t, "connect", {}, new Date(now.getTime() + LINK_TTL_MS + 1000))).toEqual({ ok: false, reason: "expired" });
  });

  it("refuses another person, another workspace and another purpose", async () => {
    const { url } = await createLink({ purpose: "connect", userId: "u1", tenantId: "t1" });
    const t = tokenOf(url);
    expect(await peekLink(t, "connect", { userId: "u2" })).toEqual({ ok: false, reason: "wrong_user" });
    expect(await peekLink(t, "connect", { tenantId: "t2" })).toEqual({ ok: false, reason: "wrong_user" });
    expect(await peekLink(t, "upload")).toEqual({ ok: false, reason: "invalid" });
    expect((await peekLink(t, "connect", { userId: "u1", tenantId: "t1" })).ok).toBe(true);
  });

  it("refuses a made-up or tampered token without a lookup, and stores only a digest", async () => {
    const { url } = await createLink({ purpose: "connect", userId: "u1", tenantId: "t1" });
    const t = tokenOf(url);
    expect(linkTokenWellFormed(t, "connect")).toBe(true);
    expect(linkTokenWellFormed(t.slice(0, -1) + (t.endsWith("a") ? "b" : "a"), "connect")).toBe(false);
    expect(linkTokenWellFormed("x".repeat(43) + "." + "y".repeat(32), "connect")).toBe(false);
    expect(await peekLink(undefined, "connect")).toEqual({ ok: false, reason: "invalid" });
    expect(h.links[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h.links)).not.toContain(t);
  });

  it("fails closed without AUTH_SECRET", async () => {
    delete process.env.AUTH_SECRET;
    await expect(createLink({ purpose: "connect", userId: "u1", tenantId: "t1" })).rejects.toThrow();
  });
});

describe("get_connect_link", () => {
  it("gives a link for this person and workspace", async () => {
    const r = await tool("get_connect_link").run({ platform: "instagram" }, { auth: auth() });
    expect(r.isError).toBeFalsy();
    const url = linkIn(r.text);
    expect(h.links[0]).toMatchObject({ purpose: "connect", userId: "u1", tenantId: "t1", payload: { platform: "instagram", provider: "META_INSTAGRAM" } });
    expect((await peekLink(tokenOf(url), "connect", { userId: "u1", tenantId: "t1" })).ok).toBe(true);
    expect(JSON.stringify(h.links)).not.toContain(tokenOf(url));
  });

  it("with no platform gives ONE hub link (no platform inside it) and says it lists every platform", async () => {
    const r = await tool("get_connect_link").run({}, { auth: auth() });
    expect(r.isError).toBeFalsy();
    const url = linkIn(r.text);
    expect(url).toContain("/mcp-link/connect?t=");
    expect(h.links).toHaveLength(1);
    expect(h.links[0]).toMatchObject({ purpose: "connect", userId: "u1", tenantId: "t1", payload: {} });
    expect((await peekLink(tokenOf(url), "connect", { userId: "u1", tenantId: "t1" })).ok).toBe(true);
    expect(tool("get_connect_link").description).toMatch(/one personal link/);
    expect(tool("get_connect_link").description).toMatch(/lists every platform/);
  });

  it("list_accounts with no account returns the one hub link", async () => {
    const data = await import("@/app/app/data");
    (data.loadAccountLists as any).mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] });
    (db.store.findFirst as any).mockResolvedValue(null);
    const r = await readTools.find((t) => t.name === "list_accounts")!.run({}, { auth: auth() });
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/No account is connected/);
    expect(linkIn(r.text)).toContain("/mcp-link/connect?t=");
    expect(h.links).toHaveLength(1);
    expect(h.links[0].payload).toEqual({});
  });

  // E9: at the limit an account that is already connected can still be connected again, so the link is given.
  it("with a full plan still gives a link for reconnecting, the limit and a plans page address", async () => {
    h.usage.have.TIKTOK = 2;
    const r = await tool("get_connect_link").run({ platform: "tiktok" }, { auth: auth() });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("allows 2 connected accounts");
    expect(linkIn(r.text)).toContain("/mcp-link/connect?t=");
    expect(r.text).toContain("connecting again an account that is already connected");
    expect(r.text).toContain("free place");
    expect(r.text).toContain("bigger");
    expect(r.text).toContain("/en/pricing");
    expect(r.text).not.toContain("/app/billing");
    expect(h.links).toHaveLength(1);
    expect(h.links[0].payload).toEqual({ platform: "tiktok", provider: "TIKTOK" });
  });

  it("is limited to a few links an hour", async () => {
    for (let i = 0; i < LINKS_PER_HOUR; i++) expect((await tool("get_connect_link").run({ platform: "youtube" }, { auth: auth() })).isError).toBeFalsy();
    expect((await tool("get_connect_link").run({ platform: "youtube" }, { auth: auth() })).isError).toBe(true);
  });

  it("gives a WhatsApp link that says the phone is needed, and the description names WhatsApp", async () => {
    const r = await tool("get_connect_link").run({ platform: "whatsapp" }, { auth: auth() });
    expect(r.isError).toBeFalsy();
    const url = linkIn(r.text);
    expect(url).toContain("/mcp-link/connect?t=");
    expect(h.links[0]).toMatchObject({ purpose: "connect", userId: "u1", tenantId: "t1", payload: { platform: "whatsapp", provider: "META_WHATSAPP" } });
    expect(r.text).toMatch(/phone/);
    expect(r.text).toMatch(/QR code/);
    expect(r.text).toMatch(/SMS code/);
    expect(tool("get_connect_link").description).toMatch(/whatsapp/);
    expect(tool("get_connect_link").description).toMatch(/QR code/);
  });

  it("does not hold WhatsApp to the plan's account limit (one number per shop, not counted)", async () => {
    h.usage = { cap: 2, have: { META_FACEBOOK: 2, META_INSTAGRAM: 2, TIKTOK: 2, YOUTUBE: 2, META_WHATSAPP: 2 } };
    const r = await tool("get_connect_link").run({ platform: "whatsapp" }, { auth: auth() });
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toContain("allows 2 connected accounts");
    expect(h.links).toHaveLength(1);
  });

  it("refuses a role that may not configure WhatsApp", async () => {
    expect((await tool("get_connect_link").run({ platform: "whatsapp" }, { auth: auth({ role: "EDITOR" as never }) })).isError).toBe(true);
    expect(h.links).toHaveLength(0);
  });

  it("refuses a role that may not configure and an unknown platform", async () => {
    expect((await tool("get_connect_link").run({ platform: "tiktok" }, { auth: auth({ role: "VIEWER" as never }) })).isError).toBe(true);
    expect((await tool("get_connect_link").run({ platform: "myspace" }, { auth: auth() })).isError).toBe(true);
    expect(h.links).toHaveLength(0);
  });
});

describe("registration", () => {
  it("lists both link tools with the right scopes", () => {
    expect(linkTools.map((t) => [t.name, t.scope])).toEqual([
      ["get_connect_link", "read"],
      ["get_upload_link", "post"],
    ]);
    expect(mcpTools.map((t) => t.name)).toEqual(expect.arrayContaining(["get_connect_link", "get_upload_link"]));
    expect(toolsFor(auth({ scopes: ["read"] })).map((t) => t.name)).not.toContain("get_upload_link");
    expect(toolsFor(auth({ scopes: ["read", "post"] })).map((t) => t.name)).toContain("get_upload_link");
  });
});

describe("upload link and /api/mcp/upload", () => {
  const mk = async (kind = "image") => tokenOf(linkIn((await tool("get_upload_link").run({ kind }, { auth: auth() })).text));

  it("get_upload_link makes a post-scope upload link", async () => {
    const r = await tool("get_upload_link").run({ kind: "video" }, { auth: auth() });
    expect(r.isError).toBeFalsy();
    expect(h.links[0]).toMatchObject({ purpose: "upload", tenantId: "t1", payload: { kind: "video" } });
  });

  it("hands the in-chat upload box its link token in _meta, and names the box in the listing", async () => {
    const r = await tool("get_upload_link").run({ kind: "image" }, { auth: auth() });
    const m = r.meta?.["gituas/upload"] as Row;
    expect(m).toMatchObject({ kind: "image" });
    expect(m.t).toBe(tokenOf(linkIn(r.text)));
    expect(tool("get_upload_link").meta).toMatchObject({ ui: { resourceUri: "ui://gituas/upload-v1.html" } });
  });

  it("the in-chat box: PUT stores the file once, as a picture of this workspace, readable from any origin", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#16846e" } }).png().toBuffer();
    const t = await mk("image");
    const put = (body: Buffer, type = "image/png", token = t) =>
      uploadPut(new Request(`https://gituas.com/api/mcp/upload?t=${encodeURIComponent(token)}`, { method: "PUT", body: new Uint8Array(body), headers: { "content-type": type, "content-length": String(body.length) } })) as unknown as Promise<Response>;
    expect((await put(png, "video/mp4")).status).toBe(400);
    const ok = await put(png);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe("*");
    const { mediaId, kind } = await ok.json();
    expect(kind).toBe("image");
    expect(h.media.find((x) => x.id === mediaId)).toMatchObject({ tenantId: "t1", userId: "u1", kind: "image" });
    expect(h.puts).toEqual([expect.objectContaining({ type: "image/jpeg" })]);
    expect(h.puts[0].pathname).toMatch(/^merchant\/t1\/mcp\/image-rand\.jpg$/);
    // Used once: the same box cannot store a second file.
    expect((await put(png)).status).toBe(410);
    expect(h.puts).toHaveLength(1);
    // Bytes that are no picture are refused and the link stays usable.
    const t2 = await mk("image");
    expect((await put(Buffer.from("<html>not a picture at all</html>"), "image/png", t2)).status).toBe(400);
    expect((await put(png, "image/png", t2)).status).toBe(200);
    const pre = uploadOptions();
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("PUT");
  });

  it("tells a Gemini user to upload on the website until Gemini itself declares it can send files", async () => {
    process.env.MCP_CLAUDE_FILES = "*";
    try {
      const gem = await tool("get_upload_link").run({ kind: "video" }, { auth: auth({ fromGemini: true }) });
      expect(gem.text).toContain("Gemini cannot send pictures or videos from its chat to Gituas yet");
      expect(instructionsFor(auth({ fromGemini: true })).startsWith("A picture or video attached in this Gemini chat")).toBe(true);
      expect(toolsFor(auth({ fromGemini: true })).some((t) => t.name === "add_chat_files")).toBe(false);
      // The day Gemini declares file uploads, the note goes and the direct tool comes, with no change in Gituas.
      const ready = auth({ fromGemini: true, uploadDeclared: true });
      expect((await tool("get_upload_link").run({ kind: "video" }, { auth: ready })).text).not.toContain("Gemini cannot");
      expect(instructionsFor(ready).startsWith("add_chat_files before posting")).toBe(true);
      expect(toolsFor(ready).some((t) => t.name === "add_chat_files")).toBe(true);
      // Every other app is untouched.
      expect((await tool("get_upload_link").run({ kind: "image" }, { auth: auth() })).text).not.toContain("Gemini");
      expect(instructionsFor(auth())).not.toContain("Gemini");
    } finally {
      delete process.env.MCP_CLAUDE_FILES;
    }
  });

  it("knows Gemini's connector sign-in address and nothing that only looks like it", () => {
    expect(isGeminiClient(["https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1"])).toBe(true);
    expect(isGeminiClient(["https://oauth-redirect-sandbox.googleusercontent.com/a/x"])).toBe(true);
    expect(isGeminiClient(["https://oauth-redirect.googleusercontent.com.evil.example/r/x", "http://oauth-redirect.googleusercontent.com/r/x", "https://evil.googleusercontent.com/r/x"])).toBe(false);
  });

  it("tells ChatGPT, and only ChatGPT, how an out-of-date connection gets the direct file tool", async () => {
    const gpt = await tool("get_upload_link").run({ kind: "image" }, { auth: auth({ client: "openai" }) });
    expect(gpt.text).toContain("add_chat_files is not among your Gituas tools");
    expect(gpt.text).toContain("press Refresh");
    const other = await tool("get_upload_link").run({ kind: "image" }, { auth: auth() });
    expect(other.text).not.toContain("Refresh");
  });

  it("presign then complete gives a media id once, for this workspace", async () => {
    const t = await mk("image");
    const p = await post({ t, step: "presign", contentType: "image/jpeg", size: 1000 });
    expect(p.status).toBe(200);
    const { pathname, uploadUrl } = await p.json();
    expect(pathname).toMatch(/^merchant\/t1\/mcp\/image-rand\.jpg$/);
    expect(uploadUrl).toContain(pathname);
    h.stored = { size: 1000, contentType: "image/jpeg" };
    const c = await post({ t, step: "complete" });
    expect(c.status).toBe(200);
    const { mediaId } = await c.json();
    expect(h.media).toEqual([expect.objectContaining({ id: mediaId, tenantId: "t1", userId: "u1", kind: "image", pathname })]);
    const again = await post({ t, step: "complete" });
    expect(again.status).toBe(410);
    expect(h.media).toHaveLength(1);
  });

  it("applies the app's rules: type for the kind, size by plan, files a day", async () => {
    const t = await mk("image");
    expect((await post({ t, step: "presign", contentType: "video/mp4", size: 10 })).status).toBe(400);
    expect((await post({ t, step: "presign", contentType: "image/png", size: 41 * 1024 * 1024 })).status).toBe(400); // free plan: 40 MB
    h.ai = 99; // paid
    expect((await post({ t, step: "presign", contentType: "image/png", size: 41 * 1024 * 1024 })).status).toBe(200);
    h.space = false;
    expect((await (await post({ t, step: "presign", contentType: "image/png", size: 10 })).json()).error).toBe("Monthly upload space used up");
    h.space = true;
    h.daily = 0;
    const r = await post({ t, step: "presign", contentType: "image/png", size: 10 });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("Too many uploads today");
  });

  it("does not use the link up when the file did not arrive or differs from what was checked", async () => {
    const t = await mk("video");
    await post({ t, step: "presign", contentType: "video/mp4", size: 5000 });
    expect((await post({ t, step: "complete" })).status).toBe(400);
    h.stored = { size: 9999, contentType: "video/mp4" };
    expect((await post({ t, step: "complete" })).status).toBe(400);
    h.stored = { size: 5000, contentType: "video/mp4" };
    expect((await post({ t, step: "complete" })).status).toBe(200);
  });

  it("complete without a presign, a bad token, a demoted member and the kill switch all refuse", async () => {
    const t = await mk("image");
    expect((await post({ t, step: "complete" })).status).toBe(400);
    expect((await post({ t: "nope", step: "presign", contentType: "image/png", size: 1 })).status).toBe(400);
    h.members[0].role = "EDITOR";
    expect((await post({ t, step: "presign", contentType: "image/png", size: 1 })).status).toBe(403);
    h.members[0].role = "OWNER";
    process.env.MCP_TENANTS = "other";
    expect((await post({ t, step: "presign", contentType: "image/png", size: 1 })).status).toBe(404);
    delete process.env.MCP_TENANTS;
    delete process.env.MCP_ENABLED;
    expect((await post({ t, step: "presign", contentType: "image/png", size: 1 })).status).toBe(404);
  });

  it("only ever writes under this workspace's own folder", async () => {
    const t = await mk("image");
    await post({ t, step: "presign", contentType: "image/png", size: 10 });
    expect(h.presigned.every((k) => k.startsWith("merchant/t1/mcp/"))).toBe(true);
  });
});
