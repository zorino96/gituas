import { beforeEach, describe, expect, it, vi } from "vitest";

// S6, S8, S9, S10, S13 on the screen itself: the handlers are pressed and the elements read (no DOM here).
const h = vi.hoisted(() => ({ threads: vi.fn(), thread: vi.fn() }));

vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), ...(await import("./hooks")).hookMock }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/i18n/client", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { useT: () => en, useLang: () => "en" };
});
vi.mock("@/app/app/telegram/inbox-actions", () => ({ loadTelegramThread: h.thread, loadTelegramThreads: h.threads }));
vi.mock("@/app/app/telegram/thread", () => ({ Thread: () => null }));
vi.mock("@/app/app/links/actions", () => ({ addOwnLinkAction: vi.fn(), removeOwnLinkAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ saveOrderAction: vi.fn(), setCodOutcomeAction: vi.fn(), setOrderStatusAction: vi.fn() }));
vi.mock("@/app/app/orders/audience-action", () => ({ refreshAudienceAction: vi.fn() }));
vi.mock("@/app/app/automation/shared", () => ({ useSaver: () => ({ pending: false, message: null, setMessage: vi.fn(), run: vi.fn() }), SaveMessage: () => null }));
vi.mock("@/app/app/whatsapp/actions", () => ({}));

import { LinksClient } from "@/app/app/links/links-client";
import OwnLinksPage from "@/app/app/links/page";
import { OrdersClient } from "@/app/app/orders/orders-client";
import { Inbox } from "@/app/app/telegram/inbox";
import { Chat, WhatsAppClient } from "@/app/app/whatsapp/whatsapp-client";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { all, mount, textOf } from "./hooks";

vi.mock("@/app/app/data", () => ({ requireWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER" }) }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/db", () => ({ db: { tenant: { findUnique: async () => ({ ownLinks: [] }) } } }));

const w = SCREENS_FIX_WORDS.en;
const button = (tree: unknown, label: string) => all(tree, (n) => n.type === "button" && textOf(n) === label)[0];
const press = (node: unknown) => (node as { props: { onClick: () => void } }).props.onClick();
const thread = (i: number) => ({ chatId: String(i), name: `Buyer ${i}`, handle: null, lastText: "hi", lastAt: "2026-12-01T00:00:00Z", needsYou: false, unread: 0, blockedBot: false, ownerBlocked: false, botState: "on" as const, restUntil: null, orderId: null });

beforeEach(() => {
  h.threads.mockReset();
  h.thread.mockReset().mockResolvedValue([]);
});

describe("telegram inbox", () => {
  it("moves to the conversation on every tap", async () => {
    const scrollIntoView = vi.fn();
    const screen = mount(() => Inbox({ storeId: "s1", threads: [thread(1)] }));
    const draw = () => screen.tree((n) => {
      const ref = n.props!.ref as { current: unknown } | undefined;
      if (ref) ref.current = { scrollIntoView };
    });
    for (const taps of [1, 2]) {
      press(all(draw(), (n) => n.type === "button" && n.props!.className === "gm-conv gm-card")[0]);
      await screen.settle();
      draw();
      expect(scrollIntoView).toHaveBeenCalledTimes(taps);
    }
    draw();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("says how many chats are left out and loads them", async () => {
    h.threads.mockResolvedValue([thread(1), thread(2)]);
    const screen = mount(() => Inbox({ storeId: "s1", threads: [thread(1)], total: 2 }));
    expect(textOf(screen.tree())).toContain("Showing 1 of 2 chats.");
    press(button(screen.tree(), w.chatsMore));
    await screen.settle();
    expect(h.threads).toHaveBeenCalledWith("s1", { older: 1 });
    expect(textOf(screen.tree())).not.toContain("Showing");
  });

  it("does not call a quiet month an empty inbox", () => {
    const shown = textOf(mount(() => Inbox({ storeId: "s1", threads: [], total: 4 })).tree());
    expect(shown).toContain(w.noRecentChats);
    expect(shown).toContain(w.chatsMore);
  });
});

describe("whatsapp", () => {
  const chats = (total: number) =>
    mount(() => WhatsAppClient({ connected: { phone: "1", name: "" }, canConfigure: false, sdk: null, chats: [], templates: null, shopPin: null, workspaceId: "t1", total, olderHref: "/app/whatsapp?older=1" })).tree();

  it("says the empty list is only the last 30 days when older chats exist", () => {
    const tree = chats(7);
    expect(textOf(tree)).toContain(w.noRecentChats);
    expect(textOf(tree)).toContain("Showing 0 of 7 chats.");
    expect(all(tree, (n) => n.props!.href === "/app/whatsapp?older=1")).toHaveLength(1);
    expect(textOf(chats(0))).not.toContain(w.noRecentChats);
  });

  const chat = { id: "9647501234567", name: "Ava", lines: [], lastInboundAt: new Date().toISOString(), ad: null };
  const open = (attached: object | null, title: string) => {
    const screen = mount(() => Chat({ chat, onBack: vi.fn(), hasPin: false, workspaceId: "t1" }));
    const tree = screen.tree();
    const inputs = all(tree, (n) => n.type === "input" && n.props!.maxLength === 20);
    if (title) (inputs[0].props!.onChange as (e: unknown) => void)({ target: { value: title } });
    const bar = all(screen.tree(), (n) => typeof n.props!.onChange === "function" && "workspaceId" in n.props!)[0];
    if (attached) (bar.props!.onChange as (v: object) => void)(attached);
    return textOf(screen.tree());
  };

  it("says before sending that buttons do not go with a file", () => {
    const file = { url: "u", kind: "image", name: "a.jpg", src: "" };
    expect(open(file, "Yes")).toContain(w.buttonsNotWithFile);
    expect(open(file, "")).not.toContain(w.buttonsNotWithFile);
    expect(open(null, "Yes")).not.toContain(w.buttonsNotWithFile);
  });
});

describe("orders list", () => {
  const draw = (older: { shown: number; total: number; href: string | null } | null) =>
    mount(() => OrdersClient({ orders: [], cityCards: [], products: [], week: { orders: 0, prevOrders: 0, cancelled: 0, totals: {}, topProduct: null } as never, older })).tree();

  it("says how many finished orders are shown and links to the rest", () => {
    const tree = draw({ shown: 200, total: 1500, href: "/app/orders?shown=400" });
    expect(textOf(tree)).toContain("the newest 200 of 1,500 are shown");
    expect(all(tree, (n) => n.props!.href === "/app/orders?shown=400")).toHaveLength(1);
    expect(textOf(draw(null))).not.toContain("are shown");
  });
});

describe("my links", () => {
  const long = `https://maps.example.com/${"a".repeat(250)}`;

  it("keeps a long pasted link whole and says it is too long", () => {
    const tree = mount(() => LinksClient({ lang: "en", workspaceId: "t1", canChange: true, initial: [], add: long, max: 20, entryMax: 200 })).tree();
    const input = all(tree, (n) => n.props!.id === "own-link")[0];
    expect(input.props!.value).toBe(long);
    expect(input.props!.maxLength).toBeUndefined();
    expect(textOf(tree)).toContain("At most 200 characters can be saved.");
    expect(all(tree, (n) => n.type === "button" && n.props!.type === "submit")[0].props!.disabled).toBe(true);
  });

  it("does not cut ?add=", async () => {
    const page = await OwnLinksPage({ searchParams: Promise.resolve({ add: long }) });
    expect(all(page, (n) => "add" in n.props!)[0].props!.add).toBe(long);
  });
});
