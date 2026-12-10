import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage", () => ({ head: vi.fn(async () => ({ url: "https://r2.example/merchant/t1/a.mp4" })) }));

import { GET, HEAD } from "@/app/m/[...key]/route";

const ctx = { params: Promise.resolve({ key: ["merchant", "t1", "a.mp4"] }) };
const req = (method: string) => new Request("https://gituas.com/m/merchant/t1/a.mp4", { method });

describe("/m media proxy", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("GET streams the upstream body, with a timeout signal on the fetch", async () => {
    const f = vi.fn(async () => new Response("bytes", { status: 200, headers: { "content-type": "video/mp4" } }));
    vi.stubGlobal("fetch", f);
    const res = await GET(req("GET"), ctx);
    expect(await res.text()).toBe("bytes");
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe("GET");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("HEAD asks upstream for headers only and cancels whatever body it gets", async () => {
    const cancel = vi.fn(async () => undefined);
    const upstream = new Response("bytes", { status: 200, headers: { "content-type": "video/mp4", "content-length": "5" } });
    Object.defineProperty(upstream, "body", { value: { cancel } });
    const f = vi.fn(async () => upstream);
    vi.stubGlobal("fetch", f);
    const res = await HEAD(req("HEAD"), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("5");
    expect(res.body).toBeNull();
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("HEAD");
    expect(cancel).toHaveBeenCalled();
  });

  it("a stalled or failed upstream is a 502, not a hung request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }));
    expect((await GET(req("GET"), ctx)).status).toBe(502);
  });
});
