import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "@/proxy";

const req = (url: string, cookie?: string) => new NextRequest(url, { headers: { host: new URL(url).host, ...(cookie ? { cookie } : {}) } });

describe("proxy language hand-off", () => {
  it("adds ?ui_lang= to the gituas.com to hawalnoos.com redirect", () => {
    const r = proxy(req("https://gituas.com/newsroom/guide", "gm_lang=ar"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide?ui_lang=ar");
  });
  it("adds nothing without a valid cookie", () => {
    expect(proxy(req("https://gituas.com/newsroom/guide", "gm_lang=xx")).headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
  });
  it("sets the cookie from ?ui_lang= and strips it", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/guide?ui_lang=ar"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
    expect(r.cookies.get("gm_lang")?.value).toBe("ar");
  });
  it("ignores unknown values and never redirects elsewhere", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/guide?ui_lang=//evil.com"));
    expect(r.headers.get("location")).toBe("https://hawalnoos.com/newsroom/guide");
    expect(r.cookies.get("gm_lang")).toBeUndefined();
  });
  it("leaves the newsroom news filter ?lang= alone", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/news?lang=ar"));
    expect(r.headers.get("location")).toBeNull();
    expect(r.cookies.get("gm_lang")).toBeUndefined();
  });
});
