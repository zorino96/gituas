import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
const hdrs = new Map<string, string>();
const set = vi.fn((name: string, value: string) => void jar.set(name, value));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n) } : undefined), set }),
  headers: async () => ({ get: (n: string) => hdrs.get(n.toLowerCase()) ?? null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/i18n/ui-lang", () => ({ rememberUiLang: vi.fn(async () => undefined) }));

import { setLangAction, setMcpLangAction } from "@/app/app/lang-actions";
import { getLang, inMcpFlowRequest } from "@/lib/i18n";
import { mcpFlowNext, mcpFlowPath, mcpFlowReferer, mcpFlowSearch, mcpLangCookieOptions, mcpLangFrom } from "@/lib/i18n/mcp-default";

beforeEach(() => {
  jar.clear();
  hdrs.clear();
  set.mockClear();
});

describe("which pages belong to an AI app's connect flow", () => {
  it.each([
    "/mcp-oauth/authorize", "/mcp-oauth/authorize?client_id=x&state=y", "/mcp-oauth", "/mcp-link/connect?t=abc", "/mcp-link/upload", "/mcp-link/tiktok/",
    "/app/mcp-done", "/app/mcp-done?error=1", "https://gituas.com/app/mcp-done", "https://gituas.com/mcp-oauth/authorize?x=1",
  ])("%s is in the flow", (p) => {
    expect(mcpFlowPath(p)).toBe(true);
    expect(mcpFlowNext(p)).toBe(true);
  });

  it.each([
    "/", "/app", "/app/billing", "/app/billing/confirm?product=AI", "/app/mcp-donex", "/mcp", "/mcp-oauthx/a", "/mcp-linked", "/login", "/connect/facebook?c=1",
    "/newsroom", "/en", "", undefined, null, 5,
  ])("%s is not in the flow", (p) => {
    expect(mcpFlowPath(p)).toBe(false);
  });

  it("a sign-in page leads into the flow only through its next or callbackUrl", () => {
    expect(mcpFlowSearch("?next=%2Fmcp-oauth%2Fauthorize%3Fclient_id%3Dx")).toBe(true);
    expect(mcpFlowSearch("?next=/mcp-link/connect?t=abc")).toBe(true);
    expect(mcpFlowSearch("?callbackUrl=https%3A%2F%2Fgituas.com%2Fmcp-oauth%2Fauthorize")).toBe(true);
    expect(mcpFlowSearch("?next=%2Fapp%2Fmcp-done")).toBe(true);
    expect(mcpFlowSearch("?next=%2Fapp%2Fbilling")).toBe(false);
    expect(mcpFlowSearch("?x=%2Fmcp-oauth%2Fauthorize")).toBe(false);
    expect(mcpFlowSearch("")).toBe(false);
  });

  it("a server action's Referer tells whether it came from the flow", () => {
    expect(mcpFlowReferer("https://gituas.com/mcp-oauth/authorize?client_id=x")).toBe(true);
    expect(mcpFlowReferer("https://gituas.com/signup?next=%2Fmcp-oauth%2Fauthorize%3Fclient_id%3Dx")).toBe(true);
    expect(mcpFlowReferer("https://gituas.com/forgot?next=%2Fmcp-link%2Fconnect%3Ft%3Da")).toBe(true);
    expect(mcpFlowReferer("https://gituas.com/signup?next=%2Fapp")).toBe(false);
    expect(mcpFlowReferer("https://gituas.com/app/billing")).toBe(false);
    expect(mcpFlowReferer("not a url")).toBe(false);
    expect(mcpFlowReferer(null)).toBe(false);
  });
});

describe("the language of a flow page", () => {
  it("is the flow's own cookie when it holds one of ours, else English", () => {
    expect(mcpLangFrom(undefined)).toBe("en");
    expect(mcpLangFrom("")).toBe("en");
    expect(mcpLangFrom("fr")).toBe("en");
    for (const l of ["ckb", "ar", "en"]) expect(mcpLangFrom(l)).toBe(l);
  });

  it("its cookie is a session cookie (no maxAge) on the whole site", () => {
    const o = mcpLangCookieOptions();
    expect(o.path).toBe("/");
    expect(o.sameSite).toBe("lax");
    expect("maxAge" in o).toBe(false);
  });

  it("getLang for the flow ignores the saved shop language and the browser's language", async () => {
    jar.set("gm_lang", "ckb");
    hdrs.set("accept-language", "ku,ar;q=0.8");
    hdrs.set("cf-ipcountry", "IQ");
    expect(await getLang({ mcpFlow: true })).toBe("en");
    // The shop keeps following its own cookie.
    expect(await getLang()).toBe("ckb");
  });

  it("a switch made inside the flow wins for the flow and leaves the saved language alone", async () => {
    jar.set("gm_lang", "ar");
    await setMcpLangAction("ckb");
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0]).toBe("gm_lang_mcp");
    expect(await getLang({ mcpFlow: true })).toBe("ckb");
    expect(jar.get("gm_lang")).toBe("ar");
    expect(await getLang()).toBe("ar");
  });

  it("the shop's own switch does not touch the flow's cookie, and a bad value is ignored", async () => {
    await setLangAction("ar");
    expect(set.mock.calls.map((c) => c[0])).toEqual(["gm_lang"]);
    expect(await getLang({ mcpFlow: true })).toBe("en");
    set.mockClear();
    await setMcpLangAction("xx" as never);
    expect(set).not.toHaveBeenCalled();
  });

  it("a server action knows it came from the flow through the Referer", async () => {
    expect(await inMcpFlowRequest()).toBe(false);
    hdrs.set("referer", "https://gituas.com/login?next=%2Fmcp-oauth%2Fauthorize%3Fclient_id%3Dx");
    expect(await inMcpFlowRequest()).toBe(true);
    hdrs.set("referer", "https://gituas.com/login?next=%2Fapp");
    expect(await inMcpFlowRequest()).toBe(false);
  });
});
