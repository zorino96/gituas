import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// S7, S13, E7/E2, bg-2, the digits of English screens and two wrong readings of a platform's answer.
const h = vi.hoisted(() => ({
  lang: "en" as "en" | "ckb" | "ar",
  gaps: [] as object[],
  inbound: [] as object[],
  smartOffStore: null as { id: string } | null,
  saved: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    order: { findMany: async () => [] },
    conversationMessage: { findMany: async () => h.inbound },
    store: { findFirst: async () => h.smartOffStore ?? null, findMany: async () => [], update: vi.fn() },
    businessProfile: { findMany: async () => [] },
    automationTemplate: { findFirst: async () => ({ id: "tpl" }), update: h.saved, create: h.saved },
  },
}));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER" }), requireWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER" }) }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => h.lang };
});
vi.mock("@/lib/oauth/gaps", () => ({ connectGaps: async () => h.gaps }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }), notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/app/app/actions", () => ({ sendMessageAction: vi.fn(), disconnectAccountAction: vi.fn() }));
vi.mock("@/app/app/messages/media-action", () => ({ sendMessageMediaAction: vi.fn() }));
vi.mock("@/app/app/messages/more-action", () => ({ moreConversationsAction: vi.fn(), olderMessagesAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ videoJobStatusAction: async () => null }));
vi.mock("@/app/app/lang-actions", () => ({ setLangAction: async () => undefined }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ cancelScheduledAction: async () => ({ ok: true }) }));
vi.mock("@/app/app/mcp/actions", () => ({ pauseRuleAction: vi.fn(), resumeRuleAction: vi.fn(), checkResumeRuleAction: vi.fn() }));
vi.mock("@/app/app/setup/setup-client", () => ({ SetupClient: () => null }));

import { GapNotes } from "@/app/connect/gap-notes";
import { ChatScreen } from "@/app/app/assistant/chat-screen";
import { ConnectErrorNotice } from "@/app/app/assistant/chat-connect";
import { saveTemplateAction } from "@/app/app/automation/actions";
import { AutomationClient } from "@/app/app/automation/automation-client";
import { TemplatesSection } from "@/app/app/automation/templates-section";
import { friendlyError } from "@/app/app/format";
import { AiAppView } from "@/app/app/mcp/view";
import { chatMarks } from "@/app/app/messages/marks";
import { MessagesClient } from "@/app/app/messages/messages-client";
import SetupPage from "@/app/app/setup/page";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { LangProvider } from "@/lib/i18n/client";
import { en } from "@/lib/i18n/en";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { ownLinksPage } from "@/lib/shop/own-links";
import { all } from "./hooks";

const html = (node: React.ReactNode, lang: "en" | "ckb" | "ar" = "en") => renderToStaticMarkup(createElement(LangProvider, { lang, children: node } as never)).replace(/&#x27;/g, "'");
const gap = { provider: "META_FACEBOOK", accountId: "p1", name: "My Page", missing: ["messages"], notSubscribed: false, movedAway: false, movedHere: false, otherAdAccounts: 0 };
const notAllowed = ENTRY_WORDS.en.notAllowed(ENTRY_WORDS.en.feature.messages);

beforeEach(() => {
  h.lang = "en";
  h.gaps = [];
  h.inbound = [];
  h.smartOffStore = null;
  h.saved.mockReset();
});

describe("reply samples (S7)", () => {
  const save = (publicSamples: string[], thanksSamples: string[] = []) =>
    saveTemplateAction("s1", "tpl", { name: "A", publicSamples, thanksSamples, dmGreeting: true, whatsappAlways: false, makeDefault: false });
  // The shop being saved, as the action reads it.
  beforeEach(() => {
    h.smartOffStore = { id: "s1", defaultTemplateId: "tpl" } as { id: string };
  });

  it("refuses a sixth line or a longer line, and saves nothing", async () => {
    const six = await save(["1", "2", "3", "", "4", "5", "6"]);
    expect(six).toEqual({ ok: false, error: SCREENS_FIX_WORDS.en.tooManySamples("Replies to questions", "6", "5") });
    const long = await save([], ["ok", "", "x".repeat(301)]);
    expect(long).toEqual({ ok: false, error: SCREENS_FIX_WORDS.en.sampleTooLong("Thank-you replies", "3", "301", "300") });
    h.lang = "ckb";
    const ku = await save(["x".repeat(301)]);
    expect(ku.ok === false && ku.error).toContain("٣٠١");
    expect(h.saved).not.toHaveBeenCalled();
  });

  it("saves five lines of 300 characters whole", async () => {
    const lines = Array.from({ length: 5 }, (_, i) => `${i}${"y".repeat(299)}`);
    expect((await save(lines)).ok).toBe(true);
    expect(h.saved.mock.calls[0][0].data.publicSamples).toEqual(lines);
  });

  it("says the limit and counts under each field", () => {
    const out = html(createElement(TemplatesSection, { storeId: "s1", defaultTemplateId: "tpl", templates: [{ id: "tpl", name: "A", publicSamples: ["abc", "abcdef"], thanksSamples: [], dmGreeting: true, whatsappAlways: false }] }));
    expect(out).toContain("2 of 5 lines. Longest line: 6 of 300 characters.");
    expect(out).toContain("0 of 5 lines. Longest line: 0 of 300 characters.");
  });
});

describe("my links (S13)", () => {
  it("carries an over-long address whole to the page that says it is too long", () => {
    const long = `https://maps.example.com/${"a".repeat(400)}`;
    expect(new URL(ownLinksPage(long)).searchParams.get("add")).toBe(long);
    expect(() => ownLinksPage("😀".repeat(3000))).not.toThrow();
  });
});

describe("the Messages screen", () => {
  const convs = [
    { id: "t1", platform: "IG", participantId: "b1", participantName: "Ava", withinWindow: true, updatedAt: "2026-12-30T00:00:00Z", messages: [{ id: "m1", text: "price?", fromUs: false, createdAt: "2026-12-30T00:00:00Z" }] },
    { id: "t2", platform: "IG", participantId: "b2", participantName: "Ben", withinWindow: true, updatedAt: "2026-12-30T00:00:00Z", messages: [{ id: "m2", text: "here", fromUs: true, createdAt: "2026-12-30T00:00:00Z" }] },
  ];
  const screen = (extra: object, lang: "en" | "ckb" = "en") =>
    html(createElement(MessagesClient, { initial: convs as never, unreadable: 0, errors: [], whatsappPath: null, connected: { FB: true, IG: true }, orderBuyers: [], ...extra }), lang);

  it("says why a chat was left unanswered and what to press (bg-2)", async () => {
    h.inbound = [{ authorId: "b1", outcomeReason: "no_product" }, { authorId: "b2", outcomeReason: "ai_limit" }];
    h.smartOffStore = { id: "s9" };
    const marks = await chatMarks("t1", convs as never);
    expect(marks).toMatchObject({ silent: { b1: "no_product", b2: "ai_limit" }, smartOff: "s9" });
    const out = screen(marks);
    expect(out).toContain(BOT_FIX.en.chatWhy.no_product);
    expect(out).toContain('href="/app/automation?store=s9"');
    expect(out).toContain(BOT_FIX.en.noProductSmart);
    // Answered since (the last message is the shop's): nothing to say.
    expect(out).not.toContain(BOT_FIX.en.chatWhy.ai_limit);
    const products = screen({ silent: { b1: "no_product" } });
    expect(products).toContain('href="/app/products"');
    expect(screen({ silent: { b1: "daily_cap" } })).toContain('href="/app/billing"');
  });

  it("writes numbers in the digits of the screen's language", () => {
    const english = screen({});
    expect(english).toContain("(2)");
    expect(english).not.toMatch(/[٠-٩]/);
    expect(screen({}, "ckb")).toContain("(٢)");
  });
});

describe("what a connect did not give (E7, E2)", () => {
  it("is said beside the chat's connect buttons", () => {
    const notes = createElement(GapNotes, { gaps: [gap] as never, lang: "en", next: "/app/assistant" });
    const out = html(createElement(ChatScreen, { workspaceId: "w1", thread: null, initialMessages: [], remaining: null, support: { url: "https://example.test", display: "+0" }, connections: { facebook: true, instagram: false }, gapNotes: notes } as never));
    expect(out).toContain(notAllowed);
    expect(out).toContain("next=%2Fapp%2Fassistant");
  });

  it("gives the reason a YouTube connect was refused, in the chat", () => {
    expect(html(createElement(ConnectErrorNotice, { code: "youtube_no_channel" }))).toContain(ENTRY_WORDS.en.errors.youtube_no_channel);
  });

  it("is said on Your AI app, with the YouTube reason", () => {
    const data = { canConfigure: false, canBill: false, ticks: { account: true, added: false, used: false }, connected: [], accounts: null, rules: null, testMode: false, freeRules: null, scheduled: [], plan: null, apps: [], zone: "Asia/Baghdad" };
    const out = html(createElement(AiAppView, { data: data as never, connectError: "youtube_no_channel", notes: createElement(GapNotes, { gaps: [gap] as never, lang: "en", next: "/app/mcp" }) }));
    expect(out).toContain(ENTRY_WORDS.en.errors.youtube_no_channel);
    expect(out).toContain(notAllowed);
  });

  it("is said on the setup page a first connection lands on", async () => {
    process.env.BUSINESS_PROFILE_ENABLED = "1";
    h.gaps = [gap];
    const page = await SetupPage({ searchParams: Promise.resolve({}) });
    delete process.env.BUSINESS_PROFILE_ENABLED;
    const notes = all(page, (n) => n.type === GapNotes);
    expect(notes).toHaveLength(1);
    expect(notes[0].props).toMatchObject({ gaps: [gap], next: "/app/setup" });
  });
});

describe("a platform's answer in plain words", () => {
  it("does not call a missing permission the 24-hour window", () => {
    const out = friendlyError("(#10) Application does not have permission for this action", en);
    expect(out).toBe(SCREENS_FIX_WORDS.en.noPermission);
    expect(friendlyError('{"code":10,"message":"(#10) This message is sent outside of allowed window."}', en)).toBe(en.errors.window24h);
    expect(friendlyError('{"code":10,"error_subcode":2018278}', en)).toBe(en.errors.window24h);
  });

  it("reads code 190 as a dead connection, and the digits 190 as nothing", () => {
    expect(friendlyError('{"code":190,"message":"Invalid OAuth access token."}', en)).toBe(en.errors.expired);
    expect(friendlyError("(#190) Invalid OAuth 2.0 Access Token", en)).toBe(en.errors.expired);
    expect(friendlyError("The picture is 190 pixels wide.", en)).toBe("The picture is 190 pixels wide.");
    expect(friendlyError("Post 1784190022 was refused.", en)).toBe("Post 1784190022 was refused.");
  });
});

describe("notifications Meta did not switch on, on Automation", () => {
  it("unticks an old tick and says what to do", () => {
    const store = { id: "s1", name: "Shop", automationEnabled: true, commentRepliesOff: false, rulesOnly: false, pausedReason: null, webhooksAt: "2026-12-01T00:00:00Z", aiReplies: true, aiBrief: "", cityFees: [], cityTimes: [], defaultTemplateId: null };
    const usage = { activePosts: 0, postSlots: null, sentToday: 0, cap: 10, aiUsed: 0, aiLimit: 10, byCredit: false, plan: "FREE" };
    const html = (deaf: boolean) =>
      renderToStaticMarkup(createElement(LangProvider, { lang: "en", children: createElement(AutomationClient, { store, stores: [], templates: [], products: [], postAutomations: {}, posts: [], postErrors: [], usage, audience: { cities: [], hours: [], languages: [], products: [], orders: 0, buyers: 0 }, deaf, metaShop: true } as never) }));
    expect(html(false)).toContain("✓ Meta notifications registered");
    expect(html(false)).toContain("0 of 4,000 characters");
    expect(html(true)).toContain("○ Meta notifications registered");
    expect(html(true)).toContain("connect the account again in Settings");
  });
});
