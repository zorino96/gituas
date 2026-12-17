import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

// add_file_from_url: any AI app gives an address and gets a media id. The address comes from the caller, so the refusals matter as much as the
// happy path. Storage, the database and the network are replaced; the address checks are the real ones.

const h = vi.hoisted(() => ({ puts: [] as any[], rows: [] as any[], max: 40 * 1024 * 1024 }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpMedia: {
      create: async ({ data }: any) => {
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
  del: async () => undefined,
}));
vi.mock("@/lib/upload-rules", () => ({
  takeUploadSpace: async () => undefined,
  uploadRuleFor: async () => ({ types: [], max: h.max }),
}));

import { directAddress, urlFilesTool } from "@/lib/mcp/tools/url-files";
import { mcpTools } from "@/lib/mcp/tools";
import type { RawResponse } from "@/lib/web/read-page";

const auth = (over: object = {}) => ({ kind: "oauth", id: "i", userId: "u1", tenantId: "t1", scopes: ["read", "post"], role: "OWNER", client: "other", ...over }) as never;
const ok = (body: Buffer): RawResponse => ({ status: 200, headers: {}, body, cut: false });
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(20)]);
const png = () => sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
const run = (urls: unknown, answer: (url: URL) => RawResponse | Promise<RawResponse>, over: object = {}) => {
  const transport = vi.fn(async (url: URL) => answer(url));
  return urlFilesTool({ transport, now: Date.now }).run({ urls }, { auth: auth(over) }).then((r) => ({ ...r, transport }));
};

beforeEach(() => {
  h.puts.length = h.rows.length = 0;
  h.max = 40 * 1024 * 1024;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("add_file_from_url", () => {
  it("is offered to every app", () => {
    expect(mcpTools.some((t) => t.name === "add_file_from_url")).toBe(true);
  });

  it("stores a picture as JPEG and a video as it came, and returns media ids in order", async () => {
    const r = await run(["https://files.example.com/a.png", "https://files.example.com/b"], async (u) => ok(u.pathname === "/a.png" ? await png() : mp4));
    expect(r.isError).toBeUndefined();
    expect(h.puts.map((p) => p.type)).toEqual(["image/jpeg", "video/mp4"]);
    expect(h.rows.map((x) => x.kind)).toEqual(["image", "video"]);
    expect(r.text).toContain("m1");
    expect(r.text).toContain("m2");
    expect(h.puts[0].pathname.startsWith("merchant/t1/mcp/")).toBe(true);
  });

  it("refuses private and local addresses without opening them", async () => {
    for (const bad of ["https://127.0.0.1/a.png", "https://localhost/a.png", "https://169.254.169.254/latest/meta-data", "https://10.0.0.5/a.png", "http://files.example.com/a.png", "ftp://files.example.com/a.png", "https://user:pw@files.example.com/a.png"]) {
      const r = await run([bad], async () => ok(mp4));
      expect(r.isError, bad).toBe(true);
      expect(r.transport, bad).not.toHaveBeenCalled();
    }
    expect(h.puts).toHaveLength(0);
  });

  it("refuses a page that is not a picture or video, and an address that does not open", async () => {
    const page = await run(["https://files.example.com/login"], async () => ok(Buffer.from("<html>sign in</html>".repeat(5))));
    expect(page.isError).toBe(true);
    expect(page.text).toMatch(/not a JPEG, PNG or WebP/);
    const gone = await run(["https://files.example.com/x.png"], async () => ({ status: 403, headers: {}, body: Buffer.alloc(0), cut: false }));
    expect(gone.isError).toBe(true);
    expect(gone.text).toMatch(/public \(no sign-in\)/);
    expect(h.puts).toHaveLength(0);
  });

  it("refuses a file over the plan's size and a role that may not publish", async () => {
    h.max = 10;
    expect((await run(["https://files.example.com/a.png"], async () => ok(await png()))).isError).toBe(true);
    h.max = 40 * 1024 * 1024;
    expect((await run(["https://files.example.com/a.png"], async () => ok(await png()), { role: "VIEWER" })).isError).toBe(true);
    expect(h.puts).toHaveLength(0);
  });

  it("refuses an empty list and more than ten addresses", async () => {
    expect((await run([], async () => ok(mp4))).isError).toBe(true);
    expect((await run(Array.from({ length: 11 }, (_, i) => `https://files.example.com/${i}`), async () => ok(mp4))).isError).toBe(true);
  });
});

describe("directAddress", () => {
  it("turns a Google Drive share link and a Dropbox share link into direct downloads", () => {
    expect(directAddress("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing")).toBe("https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp&export=download&confirm=t");
    expect(directAddress("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp")).toContain("id=1AbCdEfGhIjKlMnOp");
    expect(directAddress("https://www.dropbox.com/s/abc/photo.jpg?dl=0")).toBe("https://dl.dropboxusercontent.com/s/abc/photo.jpg");
  });

  it("leaves every other address alone", () => {
    expect(directAddress("https://files.example.com/a.png?x=1")).toBe("https://files.example.com/a.png?x=1");
    expect(directAddress("not an address")).toBe("not an address");
  });
});
