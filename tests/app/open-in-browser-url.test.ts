import { afterEach, describe, expect, it, vi } from "vitest";

import { OpenInBrowser } from "@/app/login/open-in-browser";
import { chromeIntentUrl, platformOf, safariUrl, withCampaign, withLang } from "@/app/login/open-in-browser-url";

// The component is called as a plain function (no DOM here): its hooks are stood in for, and its two buttons are pressed by hand.
const page = vi.hoisted(() => ({ platform: "other", lang: "ar" }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  useState: (v: unknown) => [v === "other" ? page.platform : v, () => undefined],
  useEffect: () => undefined,
  useRef: (v: unknown) => ({ current: v }),
}));
vi.mock("@/lib/i18n/client", () => ({ useLang: () => page.lang, useT: () => ({ auth: { common: {} } }) }));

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
  it("adds the campaign the person came from and keeps the page's own query", () => {
    const ad = "utm_source=fb_ad&utm_campaign=mcp-ar";
    expect(withCampaign("", ad)).toBe(`?${ad}`);
    expect(withCampaign("?", ad)).toBe(`?${ad}`);
    expect(withCampaign("?next=%2Fapp", ad)).toBe(`?next=%2Fapp&${ad}`);
    expect(withCampaign("?next=%2Fapp", "")).toBe("?next=%2Fapp");
    expect(withCampaign("?utm_source=tiktok", ad)).toBe("?utm_source=tiktok");
  });
  it("builds the Safari url", () => {
    expect(safariUrl({ host: "gituas.com", pathname: "/signup", search: "?a=1" })).toBe("x-safari-https://gituas.com/signup?a=1");
  });
});

describe("the language goes along to the other browser", () => {
  it("adds the page's language, in place of a lang the query already has", () => {
    expect(withLang("", "ar")).toBe("?lang=ar");
    expect(withLang("?", "en")).toBe("?lang=en");
    expect(withLang("?next=%2Fapp", "ckb")).toBe("?next=%2Fapp&lang=ckb");
    expect(withLang("?lang=en&a=1", "ar")).toBe("?lang=ar&a=1");
    expect(withLang("?next=%2Fapp&lang=ku", "ckb")).toBe("?next=%2Fapp&lang=ckb");
    expect(withLang("?ui_lang=en", "ar")).toBe("?ui_lang=en&lang=ar");
    expect(withLang("?next=%2Fapp%3Flang%3Den", "ar")).toBe("?next=%2Fapp%3Flang%3Den&lang=ar");
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Presses the open (0) or the copy (1) button and gives back the address it used. */
  async function press(button: 0 | 1, platform: string): Promise<string> {
    page.platform = platform;
    let used = "";
    const location = {
      host: "gituas.com", origin: "https://gituas.com", pathname: "/signup", search: "?next=%2Fapp", hash: "",
      set href(v: string) { used = v; },
    };
    vi.stubGlobal("window", { location });
    vi.stubGlobal("document", { visibilityState: "hidden" });
    vi.stubGlobal("navigator", { clipboard: { writeText: async (v: string) => void (used = v) } });
    const note = OpenInBrowser({ campaign: "utm_source=fb_ad" }) as unknown as { props: { children: { props: { onClick: () => unknown } }[] } };
    await note.props.children[button].props.onClick();
    return used;
  }

  it("goes into the Chrome link, the Safari link and the copied link", async () => {
    const query = "?next=%2Fapp&utm_source=fb_ad&lang=ar";
    expect(await press(0, "android")).toContain(`intent://gituas.com/signup${query}#Intent`);
    expect(await press(0, "ios")).toBe(`x-safari-https://gituas.com/signup${query}`);
    expect(await press(1, "ios")).toBe(`https://gituas.com/signup${query}`);
  });
});
