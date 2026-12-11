import { beforeEach, describe, expect, it, vi } from "vitest";

// read_web_page: the chat reads a link the owner pastes. The fetch itself is tested in tests/web/read-page.test.ts; here: what the model and the
// person get back, that a failure always says what to do instead, and that the story card counts a page read in the thread as the owner's facts.

const reader = vi.hoisted(() => ({ readWebPage: vi.fn() }));
vi.mock("@/lib/web/read-page", async (orig) => ({ ...(await orig<typeof import("@/lib/web/read-page")>()), readWebPage: reader.readWebPage }));

import { ALL_TOOLS } from "@/lib/chat/tools";
import { pageTextsOf, read_web_page, webRefusal } from "@/lib/chat/tools/reads-web";
import { wrapForModel } from "@/lib/chat/wrap";
import { toolsFor } from "@/lib/chat/registry";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { addedWords } from "@/lib/assistant/added-words";
import { WebReadError } from "@/lib/web/read-page";
import { mcpTools } from "@/lib/mcp/tools";
import { TOOL_GROUPS } from "@/lib/tools/groups";

const ctx = (lang: ToolCtx["lang"] = "en"): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang, threadId: "th1", attachments: [], review: true, deadline: Date.now() + 30_000 });

const PAGE = { url: "https://sputnikarabic.ae/a", finalUrl: "https://sputnikarabic.ae/a", title: "The case", site: "Sputnik", description: "d", published: "", text: "In 1922 a case in Egypt began.\nSecond line.", truncated: false };

beforeEach(() => vi.clearAllMocks());

describe("read_web_page", () => {
  it("is a free read with no card, marked untrusted, in the always-on set and for shops (not in any hidden group, not in /mcp)", () => {
    expect(read_web_page.risk).toBe("read");
    expect(read_web_page.permission).toBe("read");
    expect(read_web_page.untrusted).toBe(true);
    expect(read_web_page.kinds).toEqual(["shop"]);
    expect(ALL_TOOLS.some((t) => t.name === "read_web_page")).toBe(true);
    expect(toolsFor(ALL_TOOLS, "shop", "OWNER").some((t) => t.name === "read_web_page")).toBe(true);
    expect(Object.values(TOOL_GROUPS).some((g) => (g.tools as readonly string[]).includes("read_web_page"))).toBe(false);
    expect(mcpTools.some((t) => t.name === "read_web_page")).toBe(false);
    for (const lang of ["ckb", "ar", "en"] as const) expect(read_web_page.label(lang).length).toBeGreaterThan(0);
  });

  it("takes only a url and says in its description that links are read", () => {
    expect(read_web_page.schema.safeParse({ url: "https://example.com/a" }).success).toBe(true);
    expect(read_web_page.schema.safeParse({ url: "https://example.com/a", extra: 1 }).success).toBe(false);
    expect(read_web_page.schema.safeParse({}).success).toBe(false);
    expect(read_web_page.description).toMatch(/never say links cannot be read/);
  });

  it("returns the page as a document (the model reads up to 12000 characters of it) with a view line", async () => {
    reader.readWebPage.mockResolvedValue(PAGE);
    const r = await read_web_page.run(ctx(), { url: "sputnikarabic.ae/a" });
    expect(r.document).toBe(true);
    expect(r.data).toMatchObject({ title: "The case", final_url: PAGE.finalUrl, text: PAGE.text, truncated: false });
    expect(r.view?.[0]).toMatchObject({ kind: "note" });
    expect(JSON.stringify(r.view)).toContain("sputnikarabic.ae");
    const model = wrapForModel(r.data, { untrusted: true, maxChars: 24_000, stringMax: 12_000 });
    expect(model).toContain("untrusted");
    expect(model).toContain("In 1922 a case in Egypt began.");
  });

  it("keeps a long page whole up to the document limit", async () => {
    const text = "word ".repeat(2400).trim();
    reader.readWebPage.mockResolvedValue({ ...PAGE, text, truncated: true });
    const r = await read_web_page.run(ctx(), { url: "https://example.com/long" });
    expect(wrapForModel(r.data, { untrusted: true, maxChars: 24_000, stringMax: 12_000 })).toContain(text);
    expect(r.note).toMatch(/Only the first 12000 characters/);
  });

  it("turns every failure into a refusal that says what to do next, never a bare no", async () => {
    const cases: Array<[WebReadError, RegExp]> = [
      [new WebReadError("bad_url"), /full link/],
      [new WebReadError("blocked", "address"), /public link, or for the text pasted/],
      [new WebReadError("http", 403), /status 403.*paste the page's text/s],
      [new WebReadError("http", 404), /status 404/],
      [new WebReadError("type", "application/pdf"), /ask for its text pasted/],
      [new WebReadError("timeout"), /once more/],
      [new WebReadError("redirects"), /final address/],
      [new WebReadError("empty"), /paste the text/],
      [new WebReadError("network"), /once more/],
    ];
    for (const [err, want] of cases) {
      reader.readWebPage.mockRejectedValueOnce(err);
      const e = await read_web_page.run(ctx(), { url: "https://example.com/x" }).catch((x) => x);
      expect(e, err.code).toBeInstanceOf(ToolRefusal);
      expect((e as Error).message, err.code).toMatch(want);
      expect((e as Error).message, err.code).not.toMatch(/switched off|not supported/i);
    }
    reader.readWebPage.mockRejectedValueOnce(new Error("socket exploded: secret detail"));
    const unknown = await read_web_page.run(ctx(), { url: "https://example.com/x" }).catch((x) => x);
    expect((unknown as Error).message).toBe(webRefusal(new Error("x")));
    expect((unknown as Error).message).not.toContain("secret detail");
  });
});

describe("a page read in the thread counts as the facts the owner gave", () => {
  const rows = [
    { role: "user", content: "make a story from https://sputnikarabic.ae/a" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_web_page", args: { url: "https://sputnikarabic.ae/a" } }, { id: "c2", name: "get_plan_usage", args: {} }] },
    { role: "tool", content: JSON.stringify({ untrusted: true, data: { title: "The case", description: "", text: "In 1922 a case in Egypt began." } }), toolCallId: "c1" },
    { role: "tool", content: JSON.stringify({ data: { text: "Egypt 1999 other tool" } }), toolCallId: "c2" },
  ];

  it("collects the text of read_web_page results only", () => {
    const t = pageTextsOf(rows);
    expect(t).toContain("In 1922 a case in Egypt began.");
    expect(t).toContain("The case");
    expect(t).not.toContain("other tool");
    expect(pageTextsOf([{ role: "user", content: "hi" }])).toBe("");
    expect(pageTextsOf([{ role: "tool", content: "not json", toolCallId: "c1" }])).toBe("");
  });

  it("lets the story idea use a country or a year the page said, and still refuses one nobody said", () => {
    const owner = "make a story from https://sputnikarabic.ae/a";
    const idea = "A case in Egypt in 1922.";
    expect(addedWords(idea, owner).length).toBeGreaterThan(0);
    expect(addedWords(idea, `${owner}\n${pageTextsOf(rows)}`)).toEqual([]);
    expect(addedWords("A case in France in 1850.", `${owner}\n${pageTextsOf(rows)}`).length).toBeGreaterThan(0);
  });
});
