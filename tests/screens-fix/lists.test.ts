import { beforeEach, describe, expect, it, vi } from "vitest";

// S6, S8, S12: a list that leaves something out says so and offers the rest.
const h = vi.hoisted(() => ({
  msgFindMany: vi.fn(),
  msgGroupBy: vi.fn(),
  jobFindMany: vi.fn(),
  orderFindMany: vi.fn(),
  orderCount: vi.fn(),
  videoFindMany: vi.fn(),
  videoCount: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn(), useRouter: () => ({}) }));
vi.mock("@/lib/db", () => ({
  db: {
    store: { findFirst: async () => ({ id: "s1", tenantId: "t1", tgBotId: "9", waPhoneNumberId: "p1" }) },
    conversationMessage: { findMany: h.msgFindMany, groupBy: h.msgGroupBy },
    outboxJob: { findMany: h.jobFindMany },
    telegramContact: { findMany: async () => [] },
    threadPause: { findMany: async () => [] },
    order: { findMany: h.orderFindMany, count: h.orderCount },
    product: { findMany: async () => [] },
    oAuthCredential: { findFirst: async () => null },
    adVideo: { findMany: h.videoFindMany, count: h.videoCount, findFirst: async () => null },
  },
}));
vi.mock("@/app/app/data", () => {
  const ws = { id: "t1", kind: "MERCHANT", role: "OWNER", region: "iraq" };
  return { currentWorkspace: async () => ws, requireWorkspace: async () => ws, loadConnections: async () => ({ META_FACEBOOK: {}, META_INSTAGRAM: {} }) };
});
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { getLang: async () => "en", dict: () => en };
});
vi.mock("@/lib/telegram/flag", () => ({ telegramEnabledFor: () => true }));
vi.mock("@/lib/shop/pause", () => ({ activePause: () => ({}), pauseThread: vi.fn(), resumeThread: vi.fn() }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: async () => null }));
vi.mock("@/lib/whatsapp/history-import", () => ({ importSummary: async () => null, listWaContacts: async () => null }));
vi.mock("@/lib/orders/bad-cod", () => ({ loadBadCod: async () => ({ flagged: new Map(), storeCount: new Map() }), priorBadCodCount: () => 0 }));
vi.mock("@/lib/orders/page-stats", () => ({ loadOrderStats: async () => ({ cityCards: [], week: {} }) }));
vi.mock("@/lib/shop/state", () => ({ loadShopState: async () => ({ store: { id: "s1" }, stores: [], products: [] }) }));
vi.mock("@/lib/shop/store-labels", () => ({ storeChoices: async () => [] }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: () => true }));
vi.mock("@/lib/ai/for-store", () => ({ aiFor: () => ({ meter: {} }) }));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: async () => ({ optionalOpen: true, percent: 0, partUsed: false }) }));
vi.mock("@/lib/ai/render-spend", () => ({ rendersLeft: async () => 1 }));
vi.mock("@/lib/advideo/prepare", () => ({ allowances: async () => ({ LITE: { limit: 1, used: 0, left: 1 }, PRO: { limit: 0, used: 0, left: 0 }, today: { used: 0, max: 1 }, byCredit: false }) }));
vi.mock("@/lib/advideo/refs", () => ({ listRefs: async () => [], REF_LIMITS: { images: 8, videos: 3, imageBytes: 1, videoBytes: 1 } }));
vi.mock("@/lib/advideo/strategy", () => ({ loadMarketNotes: async () => "", readTodaysBrief: async () => null }));
vi.mock("@/lib/coach/profile", () => ({ loadProfile: async () => null }));

import OrdersPage from "@/app/app/orders/page";
import { loadTelegramThread, loadTelegramThreads, telegramChatTotal } from "@/app/app/telegram/inbox-actions";
import VideoPage from "@/app/app/video/page";
import WhatsAppPage from "@/app/app/whatsapp/page";
import { all } from "./hooks";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const row = (authorId: string) => ({ id: `m${authorId}`, direction: "INBOUND", content: "hi", audioUrl: null, authorId, authorName: null, createdAt: day(1), outcomeReason: null, referral: null, externalMessageId: null });
const propsWith = (tree: unknown, key: string) => all(tree, (n) => key in n.props!)[0].props!;

beforeEach(() => {
  vi.resetAllMocks();
  h.msgFindMany.mockResolvedValue([]);
  h.msgGroupBy.mockResolvedValue([]);
  h.jobFindMany.mockResolvedValue([]);
  h.orderFindMany.mockResolvedValue([]);
  h.videoFindMany.mockResolvedValue([]);
});

describe("orders", () => {
  const order = (id: string, status: string, n: number) => ({ id, status, createdAt: day(n), amountMinor: 0 });

  it("keeps every new and confirmed order, and says how many finished ones are left out", async () => {
    h.orderFindMany.mockImplementation(async (q: { where: { status: { in?: string[] } } }) => (q.where.status.in ? [order("old-open", "CONFIRMED", 1)] : [order("sent", "SENT", 5)]));
    h.orderCount.mockResolvedValue(900);
    const props = propsWith(await OrdersPage({ searchParams: Promise.resolve({}) }), "orders");
    const [openQuery, closedQuery] = h.orderFindMany.mock.calls.map((c) => c[0]);
    expect(openQuery.where.status).toEqual({ in: ["NEW", "CONFIRMED"] });
    expect(openQuery.take).toBeUndefined();
    expect(closedQuery.take).toBe(200);
    expect((props.orders as { id: string }[]).map((o) => o.id)).toEqual(["sent", "old-open"]);
    expect(props.older).toEqual({ shown: 1, total: 900, href: "/app/orders?shown=400" });
  });

  it("loads more when asked, and says nothing when nothing is left out", async () => {
    h.orderCount.mockResolvedValue(0);
    const props = propsWith(await OrdersPage({ searchParams: Promise.resolve({ shown: "400" }) }), "orders");
    expect(h.orderFindMany.mock.calls[1][0].take).toBe(400);
    expect(props.older).toBeNull();
  });
});

describe("telegram chats", () => {
  beforeEach(() => {
    process.env.TELEGRAM_ENABLED = "1";
  });
  const many = (n: number) => Array.from({ length: n }, (_, i) => row(String(1000 + i)));

  it("shows 30 days and 100 chats at first, and more without the 30 days when asked", async () => {
    h.msgFindMany.mockResolvedValue(many(150));
    expect(await loadTelegramThreads("s1")).toHaveLength(100);
    expect(h.msgFindMany.mock.calls[0][0].where.createdAt).toBeDefined();
    h.msgFindMany.mockClear();
    expect(await loadTelegramThreads("s1", { older: 1 })).toHaveLength(150);
    expect(h.msgFindMany.mock.calls[0][0].where.createdAt).toBeUndefined();
    expect(h.msgFindMany.mock.calls[0][0].take).toBe(6000);
  });

  it("searches the whole history", async () => {
    h.msgFindMany.mockResolvedValueOnce([{ authorId: "1" }]).mockResolvedValue([row("1")]);
    expect(await loadTelegramThreads("s1", { search: "hi" })).toHaveLength(1);
    for (const [q] of h.msgFindMany.mock.calls) expect(q.where.createdAt).toBeUndefined();
  });

  it("counts every chat the list can show", async () => {
    h.msgGroupBy.mockResolvedValue([{ authorId: "1" }, { authorId: "2" }, { authorId: null }]);
    expect(await telegramChatTotal("s1")).toBe(2);
    // Counted as the list counts them: a chat only the shop wrote in is one too, so older chats are never hidden behind it.
    expect(h.msgGroupBy.mock.calls[0][0].where).toEqual({ storeId: "s1", platform: "TELEGRAM" });
  });

  it("opens a chat whose messages are all older than 30 days", async () => {
    h.msgFindMany.mockImplementation(async (q: { where: { createdAt?: unknown } }) => (q.where.createdAt ? [] : [row("777")]));
    expect((await loadTelegramThread("s1", "777")).map((l) => l.id)).toEqual(["m777"]);
  });
});

describe("whatsapp chats", () => {
  const page = async (sp: Record<string, string>) => propsWith(await WhatsAppPage({ searchParams: Promise.resolve(sp) }), "chats");

  it("tells the screen how many there are and where the older ones are", async () => {
    h.msgFindMany.mockResolvedValue(Array.from({ length: 150 }, (_, i) => row(String(1000 + i))));
    h.msgGroupBy.mockResolvedValue(Array.from({ length: 180 }, (_, i) => ({ authorId: String(i) })));
    const first = await page({});
    expect(first.chats).toHaveLength(100);
    expect(first.total).toBe(180);
    expect(first.olderHref).toBe("/app/whatsapp?older=1");
    expect(h.msgFindMany.mock.calls[0][0].take).toBe(3000);
    h.msgFindMany.mockClear();
    const next = await page({ older: "1" });
    expect(next.chats).toHaveLength(150);
    expect(next.olderHref).toBe("/app/whatsapp?older=2");
    expect(h.msgFindMany.mock.calls[0][0].where.createdAt.gt.getTime()).toBe(0);
  });
});

describe("videos", () => {
  const job = (i: number) => ({ id: `j${i}`, tier: "LITE", status: "DRAFT", source: "MANUAL", topic: null, productId: null, caption: null, videoUrl: null, error: null, createdAt: day(1), postedAt: null, spec: {}, results: null });
  const page = async (sp: Record<string, string>) => propsWith(await VideoPage({ searchParams: Promise.resolve(sp) }), "jobs");

  it("says there are older videos and loads them", async () => {
    h.videoFindMany.mockImplementation(async (q: { take: number }) => Array.from({ length: Math.min(q.take, 45) }, (_, i) => job(i)));
    h.videoCount.mockResolvedValue(45);
    expect((await page({})).older).toEqual({ total: 45, href: "/app/video?store=s1&videos=60" });
    const more = await page({ videos: "60" });
    expect(more.jobs).toHaveLength(45);
    expect(more.older).toBeNull();
  });
});
