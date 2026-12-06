import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "@/proxy";

const req = (url: string, cookie?: string) => new NextRequest(url, { headers: { host: new URL(url).host, ...(cookie ? { cookie } : {}) } });

describe("proxy language hand-off", () => {
  it("adds ?lang= to the gituas.com to hawalnoos.com redirect", () => {
    const r = proxy(req("https://gituas.com/newsroom/guide", "gm_lang=ar"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide?lang=ar");
  });
  it("adds nothing without a valid cookie", () => {
    expect(proxy(req("https://gituas.com/newsroom/guide", "gm_lang=xx")).headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
  });
  it("sets the cookie from ?lang= and strips it", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/guide?lang=ar"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
    expect(r.cookies.get("gm_lang")?.value).toBe("ar");
  });
  it("ignores unknown values and never redirects elsewhere", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/guide?lang=//evil.com"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
    expect(r.cookies.get("gm_lang")).toBeUndefined();
  });
});
