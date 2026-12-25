import { beforeEach, describe, expect, it, vi } from "vitest";

// The banner of the AI notice (src/app/app/ai-room-banner.tsx), its place beside the renewal banner, and the trial note.

const m = vi.hoisted(() => ({
  room: null as null | Record<string, unknown>,
  cookie: "",
  path: "/app",
  role: "OWNER" as "OWNER" | "ADMIN",
  balance: 0,
  renewals: [] as Record<string, unknown>[],
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => (m.cookie ? { value: m.cookie } : undefined) })),
  headers: vi.fn(async () => ({ get: () => m.path })),
}));
vi.mock("@/lib/billing/ai-room", async (orig) => ({ ...(await orig<typeof import("@/lib/billing/ai-room")>()), aiRoomOf: vi.fn(async () => m.room) }));
vi.mock("@/lib/billing/reminders-run", () => ({ renewalItemsOf: vi.fn(async () => m.renewals) }));
vi.mock("@/lib/i18n/ui-lang", () => ({ syncUiLang: vi.fn(async () => {}) }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ({ id: "t1", role: m.role })) }));
vi.mock("@/lib/billing/free-trial", () => ({ trialOf: vi.fn(async () => ({ kind: "used", orders: 15, replies: 1, by: "orders" })) }));
vi.mock("@/lib/shop/smart-gate", () => ({ workspacePays: vi.fn(async () => false) }));
vi.mock("@/lib/ai/credit", () => ({ creditOf: vi.fn(async () => m.balance) }));

import { AiRoomBanner } from "@/app/app/ai-room-banner";
import { RenewalBanner } from "@/app/app/renewal-banner";
import { TrialNote } from "@/app/app/trial-note";
import { aiRoomKey, aiRoomOf } from "@/lib/billing/ai-room";
import { baghdadDate } from "@/lib/billing/reminders";

type Node = { props?: Record<string, unknown> } | null | undefined;
/** The props of every billing note in an element tree. */
const notes = (node: unknown): Record<string, unknown>[] => {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(notes);
  const props = (node as Node)?.props;
  if (!props) return [];
  return "noteKey" in props ? [props] : notes(props.children);
};

const out = { level: "out", plan: "PRO", periodEnd: null, optional: true, free: false, refId: "inv1" };
const banner = async (role: "OWNER" | "ADMIN" = "OWNER") => notes(await AiRoomBanner({ tenantId: "t1", role, lang: "en" }));
const renewals = async () => notes(await RenewalBanner({ tenantId: "t1", role: "OWNER", lang: "en", remember: false }));
const ends = (product: string) => ({ product, refId: product === "SHOP" ? "s1" : "", plan: "PRO", storeName: "Bazaar", paidUntil: new Date(Date.now() + 86_400_000) });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { room: out, cookie: "", path: "/app", role: "OWNER", balance: 0, renewals: [] });
});

describe("the AI-room banner", () => {
  it("shows the title, the text, two buttons and a dismiss button to the person who may pay", async () => {
    const [n] = await banner();
    expect(n).toMatchObject({
      title: "Your AI is used up",
      renew: "Top up",
      href: "/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1",
      second: { label: "Renew", href: "/app/billing/confirm?product=AI&plan=PRO&ws=t1" },
      dismissible: true,
      noteKey: `AI.out-t1.${baghdadDate(Date.now())}`,
    });
    expect(String(n.hint)).toContain("The AI of your Pro plan is used up");
  });

  it("without a paid plan: the Basic plan or a top-up", async () => {
    m.room = { ...out, plan: null, free: true };
    const [n] = await banner();
    expect(n).toMatchObject({ renew: "Get the Basic plan", second: { label: "Top up" } });
  });

  it("next to an older shop plan there is the top-up button alone, never twice", async () => {
    m.room = { ...out, calendar: true };
    const [n] = await banner();
    expect(n).toMatchObject({ renew: "Top up", href: "/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1" });
    expect(n.second).toBeUndefined();
  });

  it("nothing for staff, when all is well, or once dismissed; used up comes back the next day", async () => {
    expect(await banner("ADMIN")).toEqual([]);
    expect(aiRoomOf).not.toHaveBeenCalled();
    m.room = { ...out, level: "ok" };
    expect(await banner()).toEqual([]);
    m.room = null;
    expect(await banner()).toEqual([]);
    m.room = out;
    m.cookie = aiRoomKey({ level: "out", periodEnd: null }, new Date(), "t1");
    expect(await banner()).toEqual([]);
    m.cookie = aiRoomKey({ level: "out", periodEnd: null }, new Date(Date.now() - 86_400_000), "t1");
    expect(await banner()).toHaveLength(1);
    // Closed in another workspace: this one still says it.
    m.cookie = aiRoomKey({ level: "out", periodEnd: null }, new Date(), "t2");
    expect(await banner()).toHaveLength(1);
  });

  it("a failing read only hides it", async () => {
    vi.mocked(aiRoomOf).mockRejectedValueOnce(new Error("down"));
    expect(await banner()).toEqual([]);
  });
});

describe("never two notes about the AI plan", () => {
  it("the AI notice wins over the AI plan's renewal note; a shop plan's note stays", async () => {
    m.renewals = [ends("AI"), ends("SHOP")];
    const shown = await renewals();
    expect(shown.map((n) => String(n.noteKey).split(".")[0])).toEqual(["SHOP"]);
  });

  it("the AI plan's renewal note stays beside a notice that offers no renewal", async () => {
    m.renewals = [ends("AI")];
    m.room = { ...out, calendar: true };
    expect(await banner()).toHaveLength(1);
    expect((await renewals()).map((n) => String(n.noteKey).split(".")[0])).toEqual(["AI"]);
  });

  it("the renewal note shows when there is no AI notice, or it was dismissed", async () => {
    m.renewals = [ends("AI")];
    m.room = null;
    expect(await renewals()).toHaveLength(1);
    m.room = out;
    m.cookie = aiRoomKey({ level: "out", periodEnd: null }, new Date(), "t1");
    expect(await renewals()).toHaveLength(1);
    m.cookie = "";
    expect(await renewals()).toEqual([]);
  });

  it("once the AI plan has ended its note stays, cannot be closed, and the AI notice does not show", async () => {
    m.room = { ...out, plan: null };
    m.renewals = [{ ...ends("AI"), paidUntil: new Date(Date.now() - 86_400_000) }];
    const [n, ...more] = await renewals();
    expect(more).toEqual([]);
    expect(n).toMatchObject({ dismissible: false, href: "/app/billing" });
    expect(String(n.title)).toContain("has ended");
    expect(await banner()).toEqual([]);
    // Only an AI plan that ended does this: a shop plan's note goes beside the AI notice.
    m.renewals = [{ ...ends("SHOP"), paidUntil: new Date(Date.now() - 86_400_000) }];
    expect(await banner()).toHaveLength(1);
  });
});

describe("the trial note", () => {
  const note = () => TrialNote({ tenantId: "t1", lang: "en" });

  it("says finished only when AI replies have really stopped: not while a balance pays for them", async () => {
    m.room = null;
    expect(await note()).not.toBeNull();
    m.balance = 2;
    expect(await note()).toBeNull();
  });

  it("is not shown together with the banner's used-up note, but is where the banner is not", async () => {
    expect(await note()).toBeNull();
    m.path = "/app/billing";
    expect(await note()).not.toBeNull();
    m.path = "/app";
    m.role = "ADMIN"; // no banner for staff
    expect(await note()).not.toBeNull();
    m.role = "OWNER";
    m.room = { ...out, level: "low" };
    expect(await note()).not.toBeNull();
  });
});
