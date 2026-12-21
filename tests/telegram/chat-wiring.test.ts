import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Telegram in the owner chat, wiring (TP30): the registry offers the Telegram tools only to a workspace that has Telegram on (two base reads while no bot
// is connected), the flag-off tool list and system text are byte-identical, the answer guard knows Telegram is real, and a pasted bot token never goes
// through the chat.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  appendMessage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/chat/store", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/store")>()), appendMessage: h.appendMessage }));

import { checkAnswer, type AnswerFacts } from "@/lib/chat/answer-guard";
import { indexTools, toolSpecs, toolsFor } from "@/lib/chat/registry";
import { telegramToolTier } from "@/lib/chat/telegram-gate";
import { hasTelegramToken, redactTelegramToken, runTokenTurn, tokenAnswer, TOKEN_REMOVED } from "@/lib/chat/telegram-token";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { TELEGRAM_BASE_NAMES, TELEGRAM_CHAT_TOOLS, TELEGRAM_TOOL_NAMES } from "@/lib/chat/tools/more-tg-index";
import { uiNamesFor } from "@/lib/chat/ui-names";
import { systemPrompt, type SystemInput } from "@/lib/chat/system";
import { buildKnowledge } from "@/lib/assistant/knowledge";
import { roleMayUse, STAFF_DENIED_TOOLS } from "@/lib/workspace/tool-access";
import { mcpNameOf } from "@/lib/tools/registry";

const names = (o?: Parameters<typeof toolsFor>[3], role: "OWNER" | "ADMIN" | "MEMBER" = "OWNER") => toolsFor(ALL_TOOLS, "shop", role, o).map((t) => t.name);
const withoutTelegram = ALL_TOOLS.filter((t) => !TELEGRAM_TOOL_NAMES.has(t.name));
const TOKEN = "123456789:AAH-test_token_value_0123456789abcdefg";

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  h.store.findFirst.mockReset();
  h.appendMessage.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("the registry and the Telegram tools", () => {
  it("has unique names (indexTools throws on a duplicate)", () => {
    expect(() => indexTools(ALL_TOOLS)).not.toThrow();
    expect(TELEGRAM_CHAT_TOOLS.length).toBe(TELEGRAM_TOOL_NAMES.size);
    // 37 with TELEGRAM_OWNER_ALERTS unset; the three owner alert tools are added only when it is "1" at start (owner-tools.test.ts).
    expect(TELEGRAM_TOOL_NAMES.size).toBe(process.env.TELEGRAM_OWNER_ALERTS === "1" ? 40 : 37);
  });

  it("offers a workspace with the flag off exactly today's list, byte for byte", () => {
    const before = toolsFor(withoutTelegram, "shop", "OWNER");
    for (const o of [undefined, {}, { telegram: false }] as const) {
      const now = toolsFor(ALL_TOOLS, "shop", "OWNER", o);
      expect(now.map((t) => t.name)).toEqual(before.map((t) => t.name));
      expect(JSON.stringify(toolSpecs(now))).toBe(JSON.stringify(toolSpecs(before)));
    }
    for (const role of ["ADMIN", "MEMBER"] as const) expect(names(undefined, role).some((n) => TELEGRAM_TOOL_NAMES.has(n))).toBe(false);
  });

  it("gives a workspace with no bot only the status and the guide", () => {
    const got = names({ telegram: "base" }).filter((n) => TELEGRAM_TOOL_NAMES.has(n));
    expect(got.sort()).toEqual(["get_telegram_guide", "telegram_status"]);
    expect([...TELEGRAM_BASE_NAMES].sort()).toEqual(got);
  });

  it("gives a workspace with a bot the whole set, and keeps everything else the same", () => {
    for (const o of [{ telegram: true }, { telegram: "full" as const }]) {
      const all = names(o);
      for (const n of TELEGRAM_TOOL_NAMES) expect(all, n).toContain(n);
      expect(all.filter((n) => !TELEGRAM_TOOL_NAMES.has(n))).toEqual(names());
    }
  });

  it("measures what the Telegram tools add to a model call, and keeps it inside a budget", () => {
    const bytes = (o?: Parameters<typeof toolsFor>[3]) => JSON.stringify(toolSpecs(toolsFor(ALL_TOOLS, "shop", "OWNER", o))).length;
    const off = bytes();
    const base = bytes({ telegram: "base" }) - off;
    const full = bytes({ telegram: true }) - off;
    console.info(`telegram tool specs: base +${base} bytes, full +${full} bytes (flag off ${off})`);
    expect(base).toBeLessThan(4_000);
    expect(full).toBeLessThan(process.env.TELEGRAM_OWNER_ALERTS === "1" ? 32_000 : 30_000);
    expect(off + full).toBeLessThan(180_000);
  });

  it("keeps the destructive Telegram tools away from staff, and the owner has them", () => {
    for (const n of ["delete_telegram_post", "edit_telegram_post", "block_telegram_user", "remove_telegram_channel"]) {
      expect(STAFF_DENIED_TOOLS, n).toContain(n);
      expect(names({ telegram: true }, "MEMBER"), n).not.toContain(n);
      expect(names({ telegram: true }, "OWNER"), n).toContain(n);
    }
    const member = ALL_TOOLS.find((t) => t.name === "send_telegram_message")!;
    expect(roleMayUse("MEMBER", member)).toBe(true);
    for (const t of TELEGRAM_CHAT_TOOLS.filter((x) => x.permission === "configure")) expect(names({ telegram: true }, "MEMBER"), t.name).not.toContain(t.name);
  });

  it("keeps voice and disconnecting off /mcp, and every other Telegram chat tool under its own name", () => {
    expect(mcpNameOf("send_telegram_voice")).toBeNull();
    expect(mcpNameOf("disconnect_telegram")).toBeNull();
    expect(mcpNameOf("post_telegram")).toBe("post_telegram");
  });
});

describe("telegramToolTier", () => {
  it("is false without a query while the flag is off", async () => {
    expect(await telegramToolTier("t1")).toBe(false);
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
  it("is base without a bot and full with one, and honours the canary list", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.store.findFirst.mockResolvedValueOnce(null);
    expect(await telegramToolTier("t1")).toBe("base");
    h.store.findFirst.mockResolvedValueOnce({ id: "s1" });
    expect(await telegramToolTier("t1")).toBe("full");
    vi.stubEnv("TELEGRAM_TENANTS", "other");
    expect(await telegramToolTier("t1")).toBe(false);
  });
  it("falls back to base when the look-up fails", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    h.store.findFirst.mockRejectedValueOnce(new Error("db down"));
    expect(await telegramToolTier("t1")).toBe("base");
  });
});

describe("what the model and the person are told", () => {
  const input = (features: SystemInput["features"]): SystemInput => ({ lang: "en", uiNames: {}, state: {}, features, attachments: [], buttons: { confirm: "Confirm", cancel: "Cancel" }, nowBaghdad: "2026-12-21 10:00" });
  const base = { max: true, video: true, pictures: true };

  it("leaves the system text and the knowledge sheet identical while Telegram is off", () => {
    const off = systemPrompt(input(base));
    expect(off).not.toMatch(/telegram/i);
    expect(systemPrompt(input({ ...base, telegram: false }))).toBe(off);
    expect(buildKnowledge(base)).not.toMatch(/telegram/i);
    expect(buildKnowledge({ ...base, telegram: false })).toBe(buildKnowledge(base));
    expect(Object.keys(uiNamesFor("en"))).not.toContain("telegram");
    expect(uiNamesFor("ckb", { telegram: false })).toEqual(uiNamesFor("ckb"));
  });

  it("names Telegram, the token rule and the section when it is on", () => {
    const on = systemPrompt(input({ ...base, telegram: true }));
    expect(on).toContain("Telegram bot");
    expect(on).toContain("never ask for a bot token");
    expect(on).toContain("get_telegram_guide");
    expect(buildKnowledge({ ...base, telegram: true })).toMatch(/- Telegram: .*never in the chat/);
    for (const lang of ["en", "ckb", "ar"] as const) expect(uiNamesFor(lang, { telegram: true }).telegram.length).toBeGreaterThan(0);
  });
});

describe("the answer guard", () => {
  const facts = (o: Partial<AnswerFacts> = {}): AnswerFacts => ({
    ledger: [], ownerWords: "", message: "", seen: "", earlier: [], state: "{}", written: null, labels: new Map(),
    lines: { waiting: "WAITS", failed: "FAILED", unknown: "UNKNOWN" },
    ...o,
  });
  const hits = (text: string, o: Partial<AnswerFacts> = {}) => checkAnswer(text, facts(o)).map((x) => x.name);

  it("still flags Gituas supporting Telegram while it is off", () => {
    expect(hits("I can connect your Telegram channel too.")).toEqual(["platform"]);
    expect(hits("I can connect your Telegram channel too.", { telegram: false })).toEqual(["platform"]);
    expect(checkAnswer("I can connect your Telegram channel too.", facts())[0].detail).toContain("YouTube and WhatsApp only");
  });
  it("lets the answer say Telegram when it is on, and still flags the other platforms", () => {
    expect(hits("I can connect your Telegram channel too.", { telegram: true })).toEqual([]);
    expect(hits("I can connect your Snapchat too.", { telegram: true })).toEqual(["platform"]);
    expect(checkAnswer("I can connect your Snapchat too.", facts({ telegram: true }))[0].detail).toContain("WhatsApp and Telegram only");
  });
});

describe("a bot token in the chat", () => {
  it("is found anywhere in a message, and nothing else is taken for one", () => {
    expect(hasTelegramToken(`my token ${TOKEN} please`)).toBe(true);
    expect(hasTelegramToken(`توکنەکەم ${TOKEN}`)).toBe(true);
    expect(hasTelegramToken("call 07701234567 or 12345:short")).toBe(false);
    expect(hasTelegramToken("2026-12-21 10:00:00 and 123456789:" + "a".repeat(80))).toBe(false);
  });
  it("is cut out of the text, every time it appears", () => {
    const out = redactTelegramToken(`a ${TOKEN} b ${TOKEN}`);
    expect(out).toBe(`a ${TOKEN_REMOVED} b ${TOKEN_REMOVED}`);
    expect(out).not.toContain("AAH");
    expect(TOKEN_REMOVED).toBe("[Telegram token removed]");
  });
  it("is answered in the language the person wrote, never echoing it, always pointing to the Telegram page", () => {
    for (const [text, marker] of [
      [`here is my bot token ${TOKEN} so you can connect it for me`, /Telegram page in Gituas/],
      [`ئەمە تۆکنی بۆتەکەمە ${TOKEN} بۆم بەستەوە تکایە`, /لاپەڕەی تێلیگرام/],
      [`هذا رمز البوت الخاص بي ${TOKEN} اربطه لي من فضلك`, /صفحة تيليغرام/],
    ] as const) {
      const a = tokenAnswer(text, "en");
      expect(a).toMatch(marker);
      expect(a).not.toContain(TOKEN);
      expect(a).not.toContain("AAH");
      expect(a).toContain("BotFather");
    }
  });
  it("is stored without the token and gets the fixed answer, with no model call", async () => {
    const emitted: unknown[] = [];
    h.appendMessage.mockImplementation(async (_id: string, m: { role: string; content: string; meta?: unknown }) => ({
      id: `m${emitted.length}`, threadId: "th", seq: emitted.length + 1, role: m.role, content: m.content, toolCalls: null, toolCallId: null, meta: m.meta ?? null, tainted: false, createdAt: new Date(),
    }));
    const text = redactTelegramToken(`bot token ${TOKEN} connect it`);
    await runTokenTurn({ threadId: "th", typed: `bot token ${TOKEN} connect it`, text, appLang: "en", emit: (e) => emitted.push(e) });
    expect(h.appendMessage).toHaveBeenCalledTimes(2);
    expect(h.appendMessage.mock.calls[0][1]).toMatchObject({ role: "user", content: `bot token ${TOKEN_REMOVED} connect it` });
    expect(h.appendMessage.mock.calls[1][1].role).toBe("assistant");
    expect(JSON.stringify([h.appendMessage.mock.calls, emitted])).not.toContain("AAH-test");
    expect(emitted).toHaveLength(2);
  });
});
