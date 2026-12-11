import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "@/proxy";

const req = (url: string, cookie?: string) => new NextRequest(url, { headers: { host: new URL(url).host, ...(cookie ? { cookie } : {}) } });

describe("proxy language hand-off", () => {
  it("sets the cookie from ?ui_lang= and strips it", () => {
    const r = proxy(req("https://gituas.com/app/settings?ui_lang=ar"));
    expect(r.headers.get("location")).toBe("https://gituas.com/app/settings");
    expect(r.cookies.get("gm_lang")?.value).toBe("ar");
  });
  it("ignores unknown values and never redirects elsewhere", () => {
    const r = proxy(req("https://gituas.com/app/settings?ui_lang=//evil.com"));
    expect(r.headers.get("location")).toBe("https://gituas.com/app/settings");
    expect(r.cookies.get("gm_lang")).toBeUndefined();
  });
  it("sends the retired hawalnoos.com domain to the shop domain with a permanent redirect", () => {
    const r = proxy(req("https://hawalnoos.com/newsroom/news?lang=ar"));
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe("https://gituas.com/");
    const p = proxy(req("https://www.hawalnoos.com/privacy"));
    expect(p.status).toBe(308);
    expect(p.headers.get("location")).toBe("https://gituas.com/privacy");
  });
});
