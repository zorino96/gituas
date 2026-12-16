import { describe, expect, it } from "vitest";

import { chromeIntentUrl, platformOf, safariUrl } from "@/app/login/open-in-browser-url";

const IG_ANDROID = "Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 Instagram 300.0.0.29.110 Android";
const IG_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21C62 Instagram 300.0.0.29.110";

describe("open in browser helpers", () => {
  it("detects the platform", () => {
    expect(platformOf(IG_ANDROID)).toBe("android");
    expect(platformOf(IG_IPHONE)).toBe("ios");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0) Chrome/120")).toBe("other");
  });
  it("builds the Chrome intent keeping path and query", () => {
    const u = chromeIntentUrl({ host: "gituas.com", pathname: "/login", search: "?next=%2Fapp" });
    expect(u).toBe("intent://gituas.com/login?next=%2Fapp#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fgituas.com%2Flogin%3Fnext%3D%252Fapp;end");
  });
  it("builds the Safari url", () => {
    expect(safariUrl({ host: "gituas.com", pathname: "/signup", search: "?a=1" })).toBe("x-safari-https://gituas.com/signup?a=1");
  });
});
