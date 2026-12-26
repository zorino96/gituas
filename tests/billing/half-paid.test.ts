import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The e-mail about a payment that was started and not finished (src/lib/billing/half-paid.ts): who gets it, who never does, once per
// workspace, the words in three languages, and that the billing mails that were there before did not change.

type Row = Record<string, unknown>;
type Sent = { to: string; subject: string; text: string; html: string; replyTo?: string };

const m = vi.hoisted(() => ({
  emailEnabled: true,
  invoices: [] as Row[],
  tenants: new Map<string, Row>(),
  stores: new Map<string, Row>(),
  langs: new Map<string, string>(),
  reminders: [] as Row[],
  sent: [] as Sent[],
  answer: "pending" as string,
  /** Wayl's answer for one invoice, when it is not `answer`. */
  answers: new Map<string, string>(),
  /** What confirmInvoice wrote down while it asked. */
  lastError: null as string | null,
  /** Addresses whose mail does not go out. */
  refused: new Set<string>(),
  now: new Date(0),
}));

vi.mock("@/lib/db", () => {
  type Where = {
    id?: { in?: string[]; not?: string };
    tenantId?: string;
    status: string;
    env: string;
    product: { in: string[] };
    createdAt: { gte: Date; lte: Date };
    tenant: { kind: string; unlimited: boolean };
  };
  const time = (v: unknown) => (v as Date).getTime();
  return {
    db: {
      invoice: {
        findMany: vi.fn(async ({ where, take }: { where: Where; take: number }) => {
          if (where.id?.in) return where.id.in.map(() => ({ lastError: m.lastError }));
          return m.invoices
            .filter((i) => {
              if (where.id?.not) {
                const same = i.tenantId === where.tenantId && i.id !== where.id.not && i.status === where.status && i.env === where.env;
                return same && i.url !== null && time(i.createdAt) >= time(where.createdAt.gte);
              }
              const t = m.tenants.get(i.tenantId as string)!;
              return (
                i.status === where.status &&
                i.env === where.env &&
                where.product.in.includes(i.product as string) &&
                i.url !== null &&
                time(i.createdAt) >= time(where.createdAt.gte) &&
                time(i.createdAt) <= time(where.createdAt.lte) &&
                t.kind === where.tenant.kind &&
                t.unlimited === where.tenant.unlimited
              );
            })
            .sort((a, b) => time(b.createdAt) - time(a.createdAt))
            .slice(0, take)
            .map((i) => ({ ...i, tenant: m.tenants.get(i.tenantId as string), store: i.storeId ? (m.stores.get(i.storeId as string) ?? null) : null }));
        }),
        findFirst: vi.fn(async ({ where }: { where: { tenantId: string; createdAt?: { gt: Date }; paidAt?: { gte: Date } } }) => {
          const found = m.invoices.find(
            (i) =>
              i.tenantId === where.tenantId &&
              (!where.createdAt || time(i.createdAt) > time(where.createdAt.gt)) &&
              (!where.paidAt || (!!i.paidAt && time(i.paidAt) >= time(where.paidAt.gte))),
          );
          return found ? { id: found.id } : null;
        }),
      },
      tenantUiLang: { findUnique: vi.fn(async ({ where }: { where: { tenantId: string } }) => (m.langs.has(where.tenantId) ? { lang: m.langs.get(where.tenantId) } : null)) },
      renewalReminder: {
        findMany: vi.fn(async ({ where }: { where: { tenantId: { in: string[] }; kind: string; createdAt: { gte: Date } } }) =>
          m.reminders.filter((r) => where.tenantId.in.includes(r.tenantId as string) && r.kind === where.kind && time(r.createdAt) >= time(where.createdAt.gte)),
        ),
        create: vi.fn(async ({ data }: { data: Row }) => {
          const same = (r: Row) => ["tenantId", "kind", "product", "refId"].every((k) => r[k] === data[k]) && time(r.periodEnd) === time(data.periodEnd);
          if (m.reminders.some(same)) throw Object.assign(new Error("unique"), { code: "P2002" });
          const row = { ...data, id: `r${m.reminders.length + 1}`, channel: "pending", createdAt: m.now };
          m.reminders.push(row);
          return { id: row.id };
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
          Object.assign(m.reminders.find((r) => r.id === where.id)!, data);
        }),
      },
    },
  };
});
vi.mock("@/lib/billing/invoices", async (orig) => ({
  ...(await orig<typeof import("@/lib/billing/invoices")>()),
  confirmInvoice: vi.fn(async (id: string) => m.answers.get(id) ?? m.answer),
}));
vi.mock("@/lib/mailer", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailer")>()),
  get emailEnabled() {
    return m.emailEnabled;
  },
  sendEmail: vi.fn(async (msg: Sent) => {
    m.sent.push(msg);
    return { ok: !m.refused.has(msg.to) };
  }),
}));

import { runHalfPaid } from "@/lib/billing/half-paid";
import { confirmInvoice } from "@/lib/billing/invoices";
import { LONG_LINKS_SINCE } from "@/lib/billing/link-life";
import { db } from "@/lib/db";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { reminderEmail } from "@/lib/mailer";

const NOW = new Date("2026-12-30T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const ahead = (ms: number) => new Date(NOW.getTime() + ms);

const BUYER = "buyer@example.com";
const OWNER = "owner@gituas.test";
/** The mark that keeps "$9" from turning into "9$" inside Kurdish and Arabic. */
const LRM = String.fromCodePoint(0x200e);
const URL_1 = "https://pay.example/link/1";

function tenant(id: string, over: Row = {}): void {
  m.tenants.set(id, { name: "Hana Shop", kind: "MERCHANT", unlimited: false, gituasPlan: null, gituasPaidUntil: null, mcpPlan: null, mcpPaidUntil: null, owner: { email: BUYER }, ...over });
}

/** Ids are unique across the whole file: the memory of Wayl's failures lives in the module. */
let serial = 0;
function invoice(over: Row = {}): Row {
  const row: Row = { id: `inv${++serial}`, tenantId: "t1", storeId: null, product: "AI", plan: "BASIC", amountIqd: 14000, status: "PENDING", env: "live", url: URL_1, createdAt: ago(HOUR), paidAt: null, lastError: null, ...over };
  m.invoices.push(row);
  return row;
}

const run = (now = NOW) => {
  m.now = now;
  return runHalfPaid({ now });
};
const toBuyer = () => m.sent.filter((s) => s.to !== OWNER);
const toOwner = () => m.sent.filter((s) => s.to === OWNER);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WAYL_TOKEN", "test-token");
  vi.stubEnv("WAYL_ENV", "live");
  vi.stubEnv("PAY_FOLLOWUP", "");
  vi.stubEnv("PLATFORM_OWNER_EMAIL", OWNER);
  Object.assign(m, { emailEnabled: true, invoices: [], reminders: [], sent: [], answer: "pending", lastError: null, now: NOW });
  m.tenants.clear();
  m.stores.clear();
  m.langs.clear();
  m.refused.clear();
  m.answers.clear();
  tenant("t1");
});
afterEach(() => vi.unstubAllEnvs());

describe("switched off", () => {
  it.each([
    ["PAY_FOLLOWUP=0", () => vi.stubEnv("PAY_FOLLOWUP", " 0 ")],
    ["no e-mail", () => void (m.emailEnabled = false)],
    ["no Wayl token", () => vi.stubEnv("WAYL_TOKEN", "")],
    ["Wayl in test mode", () => vi.stubEnv("WAYL_ENV", "test")],
  ])("%s: nothing is read", async (_, off) => {
    invoice();
    off();
    expect(await run()).toEqual({ checked: 0, sent: 0, failed: 0, disabled: true });
    expect(db.invoice.findMany).not.toHaveBeenCalled();
    expect(m.sent).toHaveLength(0);
  });
});

describe("who is mailed", () => {
  it("an unfinished payment: claimed, asked at Wayl, mailed once with its own link", async () => {
    const inv = invoice();
    expect(await run()).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(confirmInvoice).toHaveBeenCalledWith(inv.id);
    expect(toBuyer()).toHaveLength(1);
    expect(toBuyer()[0]).toMatchObject({ to: BUYER, replyTo: "hello@gituas.com" });
    expect(toBuyer()[0].html).toContain(`<a href="${URL_1}"`);
    expect(m.reminders[0]).toMatchObject({ tenantId: "t1", kind: "PAY_LEFT", product: "AI", refId: inv.id, periodEnd: inv.createdAt, channel: "email", sentAt: expect.any(Date) });

    expect(await run(ahead(MIN))).toEqual({ checked: 1, sent: 0, failed: 0 });
    expect(confirmInvoice).toHaveBeenCalledTimes(1);
    expect(m.sent).toHaveLength(2);
  });

  it("never reads the webhook secret, and with nothing to do is one query", async () => {
    expect(await run()).toEqual({ checked: 0, sent: 0, failed: 0 });
    expect(db.invoice.findMany).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(db.invoice.findMany).mock.calls[0])).not.toContain("webhookSecret");
    expect(vi.mocked(db.invoice.findMany).mock.calls[0][0]).toMatchObject({ take: 20, orderBy: { createdAt: "desc" } });
    expect(db.renewalReminder.findMany).not.toHaveBeenCalled();
    expect(db.invoice.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ["29 minutes old", 30 * MIN - 1, 0],
    ["30 minutes old", 30 * MIN, 1],
    ["24 hours old", DAY, 1],
    ["older than 24 hours", DAY + 1, 0],
  ])("%s", async (_, age, sent) => {
    invoice({ createdAt: ago(age) });
    expect((await run()).sent).toBe(sent);
  });

  it.each([
    ["paid already", { status: "PAID", paidAt: ago(MIN) }],
    ["expired", { status: "EXPIRED" }],
    ["a test payment", { env: "test" }],
    ["a Studio top-up", { product: "STUDIO" }],
    ["no link", { url: null }],
    ["a plan code that has no price", { plan: "GONE" }],
  ])("not for an invoice that is %s", async (_, over) => {
    invoice(over);
    expect((await run()).sent).toBe(0);
    expect(m.sent).toHaveLength(0);
  });

  it.each([
    ["an unlimited workspace", { unlimited: true }],
    ["not a shop workspace", { kind: "NEWS" }],
    ["an owner without an e-mail", { owner: { email: null } }],
    ["the platform owner", { owner: { email: ` ${OWNER.toUpperCase()} ` } }],
  ])("not for %s", async (_, over) => {
    tenant("t1", over);
    invoice();
    expect((await run()).sent).toBe(0);
    expect(m.sent).toHaveLength(0);
    expect(confirmInvoice).not.toHaveBeenCalled();
  });

  it.each(["PENDING", "CANCELLED", "EXPIRED", "PAID"])("not when the workspace has a newer invoice (%s)", async (status) => {
    invoice();
    invoice({ createdAt: ago(5 * MIN), status, ...(status === "PAID" ? { paidAt: ago(MIN) } : {}) });
    expect((await run()).sent).toBe(0);
    expect(m.sent).toHaveLength(0);
  });

  it("only the newest of two unfinished ones, once Wayl has no money for either", async () => {
    const older = invoice({ createdAt: ago(2 * HOUR) });
    const newest = invoice({ createdAt: ago(HOUR), url: "https://pay.example/link/2" });
    expect((await run()).sent).toBe(1);
    expect(vi.mocked(confirmInvoice).mock.calls.map((c) => c[0])).toEqual([newest.id, older.id]);
    expect(toBuyer()).toHaveLength(1);
    expect(toBuyer()[0].text).toContain("https://pay.example/link/2");
  });

  it.each(["paid", "paid_test", "missing", "error"])("not when Wayl says %s about an earlier link of theirs", async (answer) => {
    // The link of the first try was paid by someone else and its webhook was missed: "no money came" would make them pay twice.
    const older = invoice({ createdAt: ago(2 * DAY) });
    invoice({ url: "https://pay.example/link/2" });
    m.answers.set(older.id as string, answer);
    expect((await run()).sent).toBe(0);
    expect(m.sent).toHaveLength(0);
    expect(m.reminders).toHaveLength(0);
  });

  it("asks only about their own open links that can still be paid", async () => {
    tenant("t2");
    const mine = invoice();
    const theirs = invoice({ tenantId: "t2", createdAt: ago(2 * HOUR) });
    invoice({ createdAt: ago(4 * DAY) });
    invoice({ createdAt: ago(DAY), env: "test" });
    invoice({ createdAt: ago(DAY), url: null });
    expect((await run()).sent).toBe(2);
    expect(vi.mocked(confirmInvoice).mock.calls.map((c) => c[0])).toEqual([mine.id, theirs.id]);
  });

  it("never about a link from before links lived three days: it is dead", async () => {
    const at = new Date(LONG_LINKS_SINCE.getTime() + 2 * HOUR);
    invoice({ createdAt: new Date(LONG_LINKS_SINCE.getTime() - 1) });
    expect(await run(at)).toEqual({ checked: 0, sent: 0, failed: 0 });
    tenant("t2");
    invoice({ tenantId: "t2", createdAt: LONG_LINKS_SINCE });
    expect((await run(at)).sent).toBe(1);
  });

  it.each([
    ["paid 59 minutes before this one was made", HOUR - MIN, 0],
    ["paid one hour before", HOUR, 0],
    ["paid longer before", HOUR + MIN, 1],
  ])("money that came: %s", async (_, before, sent) => {
    const inv = invoice();
    invoice({ status: "PAID", createdAt: ago(3 * DAY), paidAt: new Date((inv.createdAt as Date).getTime() - before) });
    expect((await run()).sent).toBe(sent);
  });

  it.each([
    ["AI running", "AI", "BASIC", { gituasPlan: "BASIC", gituasPaidUntil: ahead(DAY) }, 0],
    ["AI ended", "AI", "BASIC", { gituasPlan: "BASIC", gituasPaidUntil: ago(DAY) }, 1],
    ["MCP running", "MCP", "UNLIMITED", { mcpPlan: "UNLIMITED", mcpPaidUntil: ahead(DAY) }, 0],
    ["an AI plan that includes MCP", "MCP", "UNLIMITED", { gituasPlan: "PRO", gituasPaidUntil: ahead(DAY) }, 0],
    ["an AI plan without MCP", "MCP", "UNLIMITED", { gituasPlan: "BASIC", gituasPaidUntil: ahead(DAY) }, 1],
    ["a top-up beside a running plan", "CREDITS", "CREDITS_5", { gituasPlan: "PRO", gituasPaidUntil: ahead(DAY) }, 1],
  ])("%s", async (_, product, plan, over, sent) => {
    tenant("t1", over);
    invoice({ product, plan });
    expect((await run()).sent).toBe(sent);
  });

  it.each([
    ["running", { plan: "MERCHANT", planPaidUntil: ahead(DAY) }, 0],
    ["ended", { plan: "FREE", planPaidUntil: ago(DAY) }, 1],
    ["never paid", { plan: "FREE", planPaidUntil: null }, 1],
    ["on a test code", { plan: "UNLIMITED", planPaidUntil: null }, 0],
    ["gone", null, 0],
  ])("a shop plan whose store is %s", async (_, store, sent) => {
    if (store) m.stores.set("s1", store);
    invoice({ product: "SHOP", plan: "MERCHANT", storeId: "s1", amountIqd: 15500 });
    expect((await run()).sent).toBe(sent);
  });

  it.each([
    ["6 days ago", 6 * DAY, 0],
    ["over 7 days ago", 7 * DAY + MIN, 1],
  ])("one such mail in 7 days: told %s", async (_, age, sent) => {
    m.reminders.push({ id: "old", tenantId: "t1", kind: "PAY_LEFT", product: "AI", refId: "before", periodEnd: ago(age), channel: "email", createdAt: ago(age) });
    invoice();
    expect((await run()).sent).toBe(sent);
  });

  it("another kind of reminder does not count", async () => {
    m.reminders.push({ id: "old", tenantId: "t1", kind: "D1", product: "AI", refId: "", periodEnd: ago(DAY), channel: "email", createdAt: ago(DAY) });
    invoice();
    expect((await run()).sent).toBe(1);
  });
});

describe("Wayl and the ledger", () => {
  it.each(["paid", "paid_test", "missing"])("Wayl says %s: nothing is written or sent", async (answer) => {
    m.answer = answer;
    invoice();
    expect((await run()).sent).toBe(0);
    expect(m.reminders).toHaveLength(0);
    expect(m.sent).toHaveLength(0);
  });

  it("Wayl cannot be reached: left alone, and not asked again for 10 minutes", async () => {
    m.answer = "error";
    invoice();
    expect((await run()).sent).toBe(0);
    m.answer = "pending";
    expect((await run(ahead(9 * MIN))).sent).toBe(0);
    expect(confirmInvoice).toHaveBeenCalledTimes(1);
    expect(m.reminders).toHaveLength(0);
    expect((await run(ahead(11 * MIN))).sent).toBe(1);
  });

  it("a payment of the wrong amount is not told that no money came, and Wayl is not asked about it every minute", async () => {
    m.lastError = "amount mismatch: 100";
    const inv = invoice();
    for (let n = 0; n < 5; n++) expect((await run(ahead(n * MIN))).sent).toBe(0);
    expect(confirmInvoice).toHaveBeenCalledTimes(1);
    // Later runs read it from the invoice itself.
    inv.lastError = m.lastError;
    expect((await run(ahead(HOUR))).sent).toBe(0);
    expect(confirmInvoice).toHaveBeenCalledTimes(1);
    expect(m.sent).toHaveLength(0);
  });

  it("a slow answer from Wayl does not hold up the caller; the mail it had begun still goes out, once", async () => {
    invoice();
    let answer = (_: "pending") => {};
    vi.mocked(confirmInvoice).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    const from = Date.now();
    expect(await runHalfPaid({ now: NOW, budgetMs: 40 })).toEqual({ checked: 1, sent: 0, failed: 0 });
    expect(Date.now() - from).toBeLessThan(2_000);
    expect(m.sent).toHaveLength(0);
    answer("pending");
    await vi.waitFor(() => expect(m.sent).toHaveLength(2));
    expect((await run()).sent).toBe(0);
    expect(toBuyer()).toHaveLength(1);
  });

  it("another server claimed it (P2002): nothing is sent from here", async () => {
    invoice();
    vi.mocked(db.renewalReminder.create).mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await run()).toEqual({ checked: 1, sent: 0, failed: 0 });
    expect(m.sent).toHaveLength(0);
  });

  it("two runs at once send one mail", async () => {
    invoice();
    const both = await Promise.all([run(), run()]);
    expect(both[0].sent + both[1].sent).toBe(1);
    expect(toBuyer()).toHaveLength(1);
    expect(toOwner()).toHaveLength(1);
  });

  it("a mail that failed is written down and not tried again", async () => {
    m.refused.add(BUYER);
    invoice();
    expect(await run()).toEqual({ checked: 1, sent: 0, failed: 1 });
    expect(m.reminders[0].channel).toBe("failed");
    expect(m.reminders[0].sentAt).toBeUndefined();
    expect(toOwner()[0].text).toContain("نەنێردرا");
    m.refused.clear();
    expect((await run(ahead(HOUR))).sent).toBe(0);
    expect(toBuyer()).toHaveLength(1);
  });

  it("at most 5 buyers a run, the rest on the next one; no time left means none", async () => {
    for (let n = 1; n <= 7; n++) {
      tenant(`m${n}`);
      invoice({ tenantId: `m${n}` });
    }
    expect((await runHalfPaid({ now: NOW, budgetMs: 0 })).sent).toBe(0);
    expect((await run()).sent).toBe(5);
    expect((await run()).sent).toBe(2);
  });

  it("never throws, and one broken workspace does not stop the next", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(db.invoice.findMany).mockRejectedValueOnce(new Error("no database"));
    expect(await run()).toEqual({ checked: 0, sent: 0, failed: 0 });
    tenant("t2");
    invoice({ createdAt: ago(HOUR) });
    invoice({ tenantId: "t2", createdAt: ago(2 * HOUR) });
    vi.mocked(db.invoice.findFirst).mockRejectedValueOnce(new Error("no database"));
    expect((await run()).sent).toBe(1);
    quiet.mockRestore();
  });
});

describe("the note to the platform owner", () => {
  it("says who, what, the price, the Baghdad time, the buyer's address and that the mail went out", async () => {
    invoice({ createdAt: new Date("2026-12-30T10:05:00Z") });
    await run();
    expect(m.sent.map((s) => s.to)).toEqual([BUYER, OWNER]);
    const note = toOwner()[0];
    expect(note.subject).toBe("پارەدان تەواو نەبوو: Hana Shop");
    expect(note.replyTo).toBeUndefined();
    for (const part of ["کێ: Hana Shop", "چی: Gituas AI بنەڕەت", `نرخ: ${LRM}$9`, "١٣:٠٥", `ئیمەیڵی کڕیار: ${BUYER}`, "ئیمەیڵ بۆ کڕیار: نێردرا."]) expect(note.text).toContain(part);
    expect(note.html).toContain('dir="rtl"');
  });

  it("escapes a workspace name with HTML in it", async () => {
    tenant("t1", { name: '<img src=x onerror=1> "shop"' });
    invoice();
    await run();
    const note = toOwner()[0];
    expect(note.html).not.toContain("<img");
    expect(note.html).toContain("&lt;img src=x onerror=1&gt; &quot;shop&quot;");
    expect(toBuyer()[0].html).not.toContain("<img");
  });

  it("is not sent without an owner address", async () => {
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "");
    invoice();
    expect((await run()).sent).toBe(1);
    expect(m.sent).toHaveLength(1);
  });

  it("changes nothing when it fails", async () => {
    m.refused.add(OWNER);
    invoice();
    expect(await run()).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(m.reminders[0].channel).toBe("email");
  });
});

describe("the buyer's words", () => {
  const mail = async (lang: string | null, over: Row = {}) => {
    if (lang) m.langs.set("t1", lang);
    invoice(over);
    await run();
    return toBuyer()[0];
  };

  it("Sorani when no language is stored", async () => {
    const s = await mail(null);
    expect(s.subject).toBe(`پارەدانەکەت تەواو نەبوو: پلانی بنەڕەت (${LRM}$9)`);
    expect(s.text).toBe(
      [
        `ویستت پلانی بنەڕەت (${LRM}$9) بکڕیت، بەڵام پارەدانەکە تەواو نەبوو.`,
        "تا ئێستا هیچ پارەیەکمان وەرنەگرتووە، و لینکەکە هێشتا کار دەکات.",
        "Wayl سەرەتا ژمارەی مۆبایلەکەت داوا دەکات و کۆدێکت بە واتساپ بۆ دەنێرێت، پاشان پەڕەی پارەدان دەکرێتەوە.",
        "ئەگەر خۆت کارتت نییە، لینکەکە بنێرە بۆ کەسێک کە کارتی هەیە. پلانەکە هەر بۆ هەژمارەکەی تۆ چالاک دەبێت.",
        "ئەگەر لە هەر شوێنێک گیرت خوارد، وەڵامی ئەم ئیمەیڵە بدەوە، خۆمان یارمەتیت دەدەین.",
        `تەواوکردنی پارەدان: ${URL_1}`,
        "بۆ ئەم پارەدانە تەنها ئەم ئیمەیڵەت بۆ دێت، چونکە لە Gituas دوگمەی پارەدانت داگرت.",
      ].join("\n\n"),
    );
    expect(s.html).toContain('lang="ckb" dir="rtl"');
    expect(s.html).not.toContain(RENEW_WORDS.ckb.safe);
  });

  it("English", async () => {
    const s = await mail("en");
    expect(s.subject).toBe("Your payment was not finished: Basic plan ($9)");
    expect(s.text).toBe(
      [
        "You wanted to buy the Basic plan ($9), but the payment was not finished.",
        "We have not received any money, and your link still works.",
        "Wayl first asks for your mobile number and sends a code on WhatsApp, then it opens the payment page.",
        "If you have no card yourself, send the link to someone who has one. The plan is still added to your own workspace.",
        "If you get stuck anywhere, just answer this e-mail and we will help you.",
        `Finish the payment: ${URL_1}`,
        "This is the only e-mail about this payment. You got it because you pressed pay on Gituas.",
      ].join("\n\n"),
    );
    expect(s.html).toContain('lang="en" dir="ltr"');
    expect(s.html).not.toContain("confirmation page");
    expect(s.html).toContain(">Finish the payment</a>");
  });

  it("Arabic", async () => {
    const s = await mail("ar");
    expect(s.subject).toBe(`لم تكتمل عملية الدفع: خطة «أساسية» (${LRM}$9)`);
    expect(s.text).toBe(
      [
        `أردت شراء خطة «أساسية» (${LRM}$9)، لكن عملية الدفع لم تكتمل.`,
        "لم يصلنا أي مبلغ، والرابط ما زال يعمل.",
        "تطلب Wayl أولاً رقم هاتفك وترسل رمزاً عبر واتساب، ثم تفتح صفحة الدفع.",
        "إذا لم تكن لديك بطاقة، أرسل الرابط إلى شخص لديه بطاقة. تُضاف الخطة إلى حسابك أنت.",
        "إذا واجهت أي مشكلة، رد على هذه الرسالة وسنساعدك.",
        `إكمال الدفع: ${URL_1}`,
        "هذه هي الرسالة الوحيدة عن هذه العملية. وصلتك لأنك ضغطت زر الدفع في Gituas.",
      ].join("\n\n"),
    );
    expect(s.html).toContain('lang="ar" dir="rtl"');
  });

  it.each([
    ["ckb", "باڵانسەکە هەر بۆ هەژمارەکەی تۆ زیاد دەبێت.", "باڵانسی ٥ دۆلار"],
    ["en", "The balance is still added to your own workspace.", "Credit $5"],
    ["ar", "يُضاف الرصيد إلى حسابك أنت.", "رصيد 5 دولارات"],
  ])("a top-up speaks of a balance (%s)", async (lang, line, name) => {
    const s = await mail(lang, { product: "CREDITS", plan: "CREDITS_5", amountIqd: 7750 });
    expect(s.text).toContain(line);
    expect(s.subject.endsWith(`: ${name}`)).toBe(true);
    // The name says what it is; it is not called a plan.
    expect(s.text.split("\n")[0]).toBe({ ckb: `ویستت ${name} بکڕیت، بەڵام پارەدانەکە تەواو نەبوو.`, en: `You wanted to buy ${name}, but the payment was not finished.`, ar: `أردت شراء ${name}، لكن عملية الدفع لم تكتمل.` }[lang]);
  });

  it.each([
    [6250, "MCP Unlimited plan ($4)"],
    [15500, "MCP Unlimited plan ($10)"],
  ])("MCP is named with the price of this invoice (%i dinar)", async (amountIqd, name) => {
    const s = await mail("en", { product: "MCP", plan: "UNLIMITED", amountIqd });
    expect(s.subject).toBe(`Your payment was not finished: ${name}`);
  });
});

describe("the mailer", () => {
  it("sends replyTo only when given, else the request is as before", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    const fetched = vi.fn(async (...args: [string, RequestInit]) => new Response(String(args.length), { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    vi.resetModules();
    const real = await vi.importActual<typeof import("@/lib/mailer")>("@/lib/mailer");
    const msg = { to: BUYER, subject: "s", text: "t", html: "h" };
    await real.sendEmail(msg);
    await real.sendEmail({ ...msg, replyTo: "hello@gituas.com" });
    const bodies = fetched.mock.calls.map((c) => c[1].body as string);
    const from = JSON.parse(bodies[0]).from as string;
    expect(bodies[0]).toBe(JSON.stringify({ from, to: [BUYER], subject: "s", text: "t", html: "h" }));
    expect(JSON.parse(bodies[1])).toEqual({ from, to: [BUYER], subject: "s", text: "t", html: "h", reply_to: "hello@gituas.com" });
    vi.unstubAllGlobals();
  });

  it("an existing billing mail is unchanged, confirm-page line and all", () => {
    const w = RENEW_WORDS.en;
    const r = reminderEmail({ kind: "D1", lang: "en", name: "Pro plan", when: "tomorrow", endsOn: "27 December 2026", payUrl: "https://gituas.com/app/billing" });
    const lead = w.endsOn("Pro plan", "27 December 2026");
    expect(r.text).toBe(`${lead}\n\n${w.renewLine}\n\n${w.renew}: https://gituas.com/app/billing\n\n${w.safe}\n${w.why}`);
    expect(r.html).toBe(`<!doctype html><html lang="en" dir="ltr"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:left">
<p style="margin:0 0 6px;font-size:20px;font-weight:700">${w.brand}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;font-weight:700">${lead}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7">${w.renewLine}</p>
<p style="margin:0 0 20px;text-align:center"><a href="https://gituas.com/app/billing" style="display:inline-block;background:#1f4fd6;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${w.renew}</a></p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:#6b6760">${w.safe}</p>
<p style="margin:0;font-size:13px;line-height:1.7;color:#6b6760">${w.why}</p>
</div></body></html>`);
  });
});
