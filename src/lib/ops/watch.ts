// The watch: the system finds its own faults, so a customer does not have to report them.
//   tickWatch()   called every minute (the shop-outbox route); once per hour it looks for an emergency, and once a day, from 08:00 in
//                 Baghdad, it sends the daily report. Safe to call as often as you like, and it never throws.
//   dailyReport() the report alone, nothing sent or written (the watch route's ?dry=1).
// The mail goes to OPS_ALERT_EMAIL, else PLATFORM_OWNER_EMAIL; without either the report is only logged. An emergency also goes to the
// owner's chat and devices (owner-notice.ts). Single faults are told the moment they happen (fault.ts); the hour adds how often they came back.
// Counts, tool names and ids: never a person's words.
//
// What it remembers lives in ModelOverlay (the platform-wide key/JSON table; AuditLog needs a workspace), kind "watch":
//   watch:hour:<day>T<hour>   the claim: one tick an hour does the work
//   watch:day:<day>           written once the report went out, with the day's counts (the next day compares with them)
//   watch:alert:<id>:<day>    an urgent mail that went out: at most one per signal per day (refused MCP calls: one per fault per day)
// The refused MCP calls it reads are counted in Usage (refusals.ts).

import { Prisma } from "@/generated/prisma/client";
import { notALostPost } from "@/lib/chat/health/shop";
import { quickTitle } from "@/lib/chat/loop";
import { say } from "@/lib/chat/text";
import { remainingOf } from "@/lib/chat/turn";
import { QUICK_IDS } from "@/lib/chat/types";
import { baghdadClock } from "@/lib/coach/week";
import { db } from "@/lib/db";
import { classifyFailure } from "@/lib/publishers/failure";

import { FAULT_KINDS, faultTold, tellRepeats } from "./fault";
import { mailOwner, noteInChat, pushOwner } from "./owner-notice";
import { purgeRefusals, refusalsIn } from "./refusals";
import {
  ALERTS,
  chatFaults,
  findings,
  refusalHits,
  reportOf,
  sameWords,
  sharpRise,
  SIGNALS,
  silentBots,
  tally,
  TRIED_AGAIN_MS,
  triedAgain,
  unfinishedConnects,
  urgentRefusals,
  webhooksSilent,
  type AlertId,
  type Attempt,
  type ChatLine,
  type ConnectTry,
  type Counts,
  type Hit,
  type MainNumbers,
  type SignalId,
} from "./signals";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const REPORT_FROM_HOUR = 8;
/** A chat turn may still be running this long after its question. */
const TURN_MS = 5 * MIN;
const TAKE = 10_000;
const KIND = "watch";
/** How long the messages may have been silent, shortest first: the fewer the shops, the longer it takes to be sure. */
const SILENT_HOURS = [3, 6, 12];
const LANGS = ["ckb", "ar", "en"] as const;

type Window = { from: number; to: number };
const between = (w: Window) => ({ gte: new Date(w.from), lt: new Date(w.to) });
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** Only an error's name is logged: its text may carry a piece of a record. */
const errName = (e: unknown): string => (e instanceof Error ? e.name : "unknown error");

// ---------------------------------------------------------------- what is counted, each in one window ----------------------------------------------------------------

async function publishHits(w: Window): Promise<{ hits: Hit[]; published: number }> {
  const [rows, published, scheduled] = await Promise.all([
    db.auditLog.findMany({ where: { action: "app.publish_failed", createdAt: between(w) }, take: TAKE, select: { tenantId: true, metadata: true, createdAt: true } }),
    db.auditLog.count({ where: { action: "app.publish", createdAt: between(w) } }),
    // A failed run that kept a result already left a row per platform above: only the ones that never got that far are new here.
    db.scheduledPost.findMany({ where: { status: "FAILED", updatedAt: between(w), result: { equals: Prisma.AnyNull } }, take: TAKE, select: { tenantId: true, surface: true } }),
  ]);
  const attempt = (r: { tenantId: string; metadata: unknown; createdAt: Date }): Attempt => {
    const m = obj(r.metadata);
    return { tenantId: r.tenantId, target: typeof m.target === "string" ? m.target : "?", account: typeof m.accountId === "string" ? m.accountId : null, at: r.createdAt?.getTime() };
  };
  const failed = rows
    .filter((r) => !notALostPost(r.metadata))
    .map((r) => {
      const m = obj(r.metadata);
      return { ...attempt(r), kind: classifyFailure(typeof m.error === "string" ? m.error : null), shape: m.surface === "STORY" ? " story" : m.reel ? " reel" : "" };
    });
  // A busy platform is asked again by the clock, and every try leaves a row: only the last answer is the post's.
  const passing = failed.filter((f) => f.kind === "passes_by_itself");
  const later = passing.length
    ? await db.auditLog.findMany({
        where: {
          action: { in: ["app.publish", "app.publish_failed"] },
          tenantId: { in: [...new Set(passing.map((f) => f.tenantId))] },
          createdAt: { gte: new Date(Math.min(...passing.map((f) => f.at))), lt: new Date(w.to + TRIED_AGAIN_MS) },
        },
        take: TAKE,
        select: { tenantId: true, metadata: true, createdAt: true },
      })
    : [];
  const answers = later.map(attempt);
  const hits: Hit[] = failed
    .filter((f) => f.kind !== "passes_by_itself" || !triedAgain(f, answers))
    .map((f) => ({ key: `${f.target}${f.shape} ${f.kind}`, at: f.tenantId }));
  hits.push(...scheduled.map((s) => ({ key: `scheduled${s.surface === "STORY" ? " story" : ""} not run`, at: s.tenantId })));
  return { hits, published };
}

/** The chat's faults in each window. A workspace whose AI allowance is used up gets no answer by design: it is left out. */
async function chatIn(windows: readonly Window[], now: number) {
  const since = { gte: new Date(Math.min(...windows.map((w) => w.from))) };
  const select = { threadId: true, seq: true, content: true, createdAt: true, thread: { select: { tenantId: true } } } as const;
  const [users, closings] = await Promise.all([
    db.chatMessage.findMany({ where: { role: "user", createdAt: since }, orderBy: { createdAt: "desc" }, take: TAKE, select }),
    db.chatMessage.findMany({ where: { role: "assistant", toolCalls: { equals: Prisma.AnyNull }, createdAt: since }, orderBy: { createdAt: "desc" }, take: TAKE, select }),
  ]);
  const line = (r: (typeof users)[number]): ChatLine => ({ threadId: r.threadId, seq: r.seq, content: r.content, at: r.createdAt.getTime(), tenantId: r.thread.tenantId });
  const [u, c] = [users.map(line), closings.map(line)];
  const errorTexts = Object.fromEntries((["aiStopped", "noAnswer", "turnCut"] as const).map((k) => [k, LANGS.map((l) => say(k, l))]));
  const buttons = new Set(LANGS.flatMap((l) => QUICK_IDS.map((id) => sameWords(quickTitle("shop", l, id)))));
  const found = windows.map((w) => chatFaults(u, c, { errorTexts, buttons, from: w.from, to: Math.min(w.to, now - TURN_MS) }));
  const spent = new Set<string>();
  for (const id of [...new Set(found.flatMap((f) => [...f.unanswered, ...f.errors].map((l) => l.tenantId)))].slice(0, 50)) {
    if ((await remainingOf(id).catch(() => null))?.month === 0) spent.add(id);
  }
  return found.map((f) => ({ ...f, unanswered: f.unanswered.filter((l) => !spent.has(l.tenantId)), errors: f.errors.filter((l) => !(l.key === "aiStopped" && spent.has(l.tenantId))) }));
}

async function runHits(w: Window): Promise<Hit[]> {
  const rows = await db.chatRun.findMany({ where: { status: "FAILED", createdAt: between(w) }, take: TAKE, select: { tool: true, threadId: true } });
  return rows.map((r) => ({ key: r.tool, at: r.threadId }));
}

async function guardHits(w: Window): Promise<Hit[]> {
  // "the first item of meta.guard is a string": the database leaves every other message out.
  const rows = await db.chatMessage.findMany({
    where: { createdAt: between(w), meta: { path: ["guard", "0"], string_starts_with: "" } },
    take: TAKE,
    select: { threadId: true, meta: true },
  });
  return rows.flatMap((r) => {
    const g = obj(r.meta).guard;
    return (Array.isArray(g) ? g : []).filter((x): x is string => typeof x === "string").map((x) => ({ key: x.slice(0, 40), at: r.threadId }));
  });
}

/** Messages the bot was right to leave: the owner is answering, the plan's day is full, it is not a new message, it is a sticker, a newer message of the same buyer is answered for it, or only the owner's rules answer in that shop. */
const LEFT_ON_PURPOSE = ["thread_paused", "store_off", "store_paused", "self", "daily_cap", "history", "sticker", "with_next", "rules_only"];
/** Old messages WhatsApp hands over when a number is connected are not traffic. (A plain NOT would also drop the rows without a reason.) */
const live = { OR: [{ outcomeReason: null }, { outcomeReason: { not: "history" } }] };

async function botIn(w: Window): Promise<{ hits: Hit[]; inbound: number; replies: number }> {
  const [messages, sent, inbound, replies] = await Promise.all([
    db.conversationMessage.findMany({
      where: {
        direction: "INBOUND",
        channelType: { in: ["DM", "VOICE_DM"] },
        createdAt: between(w),
        store: { is: { automationEnabled: true, pausedReason: null } },
        OR: [{ outcomeReason: null }, { outcomeReason: { notIn: LEFT_ON_PURPOSE } }],
      },
      take: TAKE,
      select: { storeId: true, store: { select: { tenantId: true } } },
    }),
    db.outboxJob.findMany({ where: { status: "SENT", updatedAt: between(w) }, distinct: ["storeId"], select: { storeId: true } }),
    db.conversationMessage.count({ where: { direction: "INBOUND", createdAt: between(w), ...live } }),
    db.outboxJob.count({ where: { status: "SENT", kind: { notIn: ["LIKE", "HIDE"] }, updatedAt: between(w) } }),
  ]);
  const rows = messages.flatMap((m) => (m.storeId && m.store ? [{ storeId: m.storeId, tenantId: m.store.tenantId }] : []));
  return { hits: silentBots(rows, new Set(sent.map((s) => s.storeId))), inbound, replies };
}

async function outboxHits(w: Window): Promise<Hit[]> {
  const rows = await db.outboxJob.findMany({ where: { status: "FAILED", updatedAt: between(w) }, take: TAKE, select: { kind: true, store: { select: { tenantId: true } } } });
  return rows.map((r) => ({ key: r.kind, at: r.store.tenantId }));
}

/** Facebook and Instagram sign-ins that were opened and left. The state row is deleted when the person comes back, the page list when they pick. */
async function connectHits(w: Window, now: number): Promise<Hit[]> {
  const over = { createdAt: between(w), expiresAt: { lt: new Date(now) } };
  const [states, choices, done] = await Promise.all([
    db.oAuthState.findMany({ where: { provider: { in: ["META_FACEBOOK", "META_INSTAGRAM"] }, ...over }, take: TAKE, select: { tenantId: true, provider: true, createdAt: true } }),
    db.oAuthPageChoice.findMany({ where: over, take: TAKE, select: { tenantId: true, createdAt: true } }),
    db.auditLog.findMany({ where: { action: "integrations.connected", createdAt: { gte: new Date(w.from) } }, take: TAKE, select: { tenantId: true, metadata: true, createdAt: true } }),
  ]);
  const tries: ConnectTry[] = [
    ...states.map((s) => ({ tenantId: s.tenantId, provider: s.provider as string, at: s.createdAt.getTime() })),
    ...choices.map((s) => ({ tenantId: s.tenantId, provider: "META_FACEBOOK", at: s.createdAt.getTime() })),
  ];
  return unfinishedConnects(
    tries,
    done.map((d) => ({ tenantId: d.tenantId, provider: String(obj(d.metadata).provider ?? ""), at: d.createdAt.getTime() })),
  );
}

async function endedHits(w: Window): Promise<Hit[]> {
  const [credentials, stores] = await Promise.all([
    // A connection with a refresh token renews itself: its short access token ending means nothing.
    db.oAuthCredential.findMany({ where: { refreshTokenEncrypted: null, expiresAt: between(w) }, take: TAKE, select: { provider: true, tenantId: true } }),
    db.store.findMany({ where: { pausedReason: { not: null } }, take: TAKE, select: { tenantId: true } }),
  ]);
  return [...credentials.map((c) => ({ key: c.provider as string, at: c.tenantId })), ...stores.map((s) => ({ key: "shop paused", at: s.tenantId }))];
}

async function signups(w: Window): Promise<{ hits: Hit[]; all: number }> {
  const rows = await db.tenant.findMany({ where: { createdAt: between(w) }, take: TAKE, select: { id: true, _count: { select: { oauthCredentials: true } } } });
  return { hits: rows.filter((t) => !t._count.oauthCredentials).map((t) => ({ key: "signup", at: t.id })), all: rows.length };
}

async function invoices(w: Window, now: number): Promise<{ hits: Hit[]; paid: number }> {
  const [open, paid] = await Promise.all([
    // A link opened in the last hour may still be paid.
    db.invoice.findMany({
      where: { status: { in: ["PENDING", "EXPIRED"] }, createdAt: between({ from: w.from, to: Math.min(w.to, now - HOUR) }) },
      take: TAKE,
      select: { tenantId: true, product: true, createdAt: true },
    }),
    db.invoice.findMany({ where: { status: "PAID", paidAt: { gte: new Date(w.from) } }, take: TAKE, select: { tenantId: true, product: true, paidAt: true } }),
  ]);
  const left = open.filter((i) => !paid.some((p) => p.tenantId === i.tenantId && p.product === i.product && !!p.paidAt && p.paidAt >= i.createdAt));
  return { hits: left.map((i) => ({ key: i.product, at: i.tenantId })), paid: paid.filter((p) => !!p.paidAt && p.paidAt.getTime() < w.to).length };
}

// ---------------------------------------------------------------- the daily report ----------------------------------------------------------------

type Numbers = Partial<Record<SignalId, Record<string, number>>>;

const dayOf = (now: number): string => {
  const c = baghdadClock(now);
  return `${c.year}-${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
};
const numbers = (c: Counts): Record<string, number> => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.n]));

export async function dailyReport(now: number): Promise<{ subject: string; text: string; counts: Numbers }> {
  const cur: Window = { from: now - DAY, to: now };
  const prev: Window = { from: now - 2 * DAY, to: now - DAY };
  const today: Partial<Record<SignalId, Counts>> = {};
  const before: Numbers = {};
  const main: Partial<MainNumbers> = {};
  const unread: string[] = [];
  const put = (id: SignalId, a: readonly Hit[], b: readonly Hit[]) => {
    today[id] = tally(a);
    before[id] = numbers(tally(b));
  };
  // One broken check must not hide the others, and it is named in the report.
  const check = async (name: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      console.error("[watch] check failed:", name, errName(e));
      unread.push(name);
    }
  };
  // One after the other: a report is in no hurry and must not take the shops' database connections.
  await check("mcp_refused", async () => {
    const [a, b] = [await refusalsIn(cur.from, cur.to), await refusalsIn(prev.from, prev.to)];
    put("mcp_refused", refusalHits(a), refusalHits(b));
    const all = (rows: typeof a) => rows.reduce((n, r) => n + r.n, 0);
    main.refused = { now: all(a), before: all(b) };
  });
  await check("publish", async () => {
    const [a, b] = [await publishHits(cur), await publishHits(prev)];
    put("publish", a.hits, b.hits);
    main.published = { now: a.published, before: b.published };
  });
  await check("chat", async () => {
    const [a, b] = await chatIn([cur, prev], now);
    const lost = (f: typeof a): Hit[] => f.unanswered.map((l) => ({ key: "chat", at: l.threadId }));
    const bad = (f: typeof a): Hit[] => f.errors.map((l) => ({ key: l.key, at: l.threadId }));
    put("chat_unanswered", lost(a), lost(b));
    put("chat_error", bad(a), bad(b));
    put("repeat", a.repeats, b.repeats);
    main.questions = { now: a.questions, before: b.questions };
    main.answers = { now: a.answers, before: b.answers };
  });
  await check("chat_run", async () => put("chat_run", await runHits(cur), await runHits(prev)));
  await check("guard", async () => put("guard", await guardHits(cur), await guardHits(prev)));
  await check("bot", async () => {
    const [a, b] = [await botIn(cur), await botIn(prev)];
    put("bot_silent", a.hits, b.hits);
    main.inbound = { now: a.inbound, before: b.inbound };
    main.replies = { now: a.replies, before: b.replies };
  });
  await check("outbox", async () => put("outbox", await outboxHits(cur), await outboxHits(prev)));
  await check("signup", async () => {
    const [a, b] = [await signups(cur), await signups(prev)];
    put("signup_unconnected", a.hits, b.hits);
    main.signups = { now: a.all, before: b.all };
    main.connected = { now: a.all - a.hits.length, before: b.all - b.hits.length };
  });
  await check("invoice", async () => {
    const [a, b] = [await invoices(cur, now), await invoices(prev, now)];
    put("invoice_unpaid", a.hits, b.hits);
    main.paid = { now: a.paid, before: b.paid };
  });
  // These two exist only as they stand now (old sign-in rows are purged, a paused shop has no date): compared with what yesterday's report saw.
  await check("connections", async () => {
    const saved = await db.modelOverlay.findUnique({ where: { key: `watch:day:${dayOf(now - DAY)}` }, select: { data: true } });
    const old = obj(obj(saved?.data).counts) as Numbers;
    today.connection_ended = tally(await endedHits(cur));
    today.connect_unfinished = tally(await connectHits(cur, now));
    before.connection_ended = old.connection_ended;
    before.connect_unfinished = old.connect_unfinished;
  });
  const counts: Numbers = {};
  for (const s of SIGNALS) if (today[s.id]) counts[s.id] = numbers(today[s.id]!);
  return { ...reportOf({ day: dayOf(now), found: findings(today, before), main, unread }), counts };
}

// ---------------------------------------------------------------- the hourly emergencies ----------------------------------------------------------------

/** `key`: what is told once a day, when it is narrower than the signal itself. */
type Urgent = { id: AlertId | "mcp_refused"; key?: string; text: string };

export async function urgentAlerts(now: number): Promise<Urgent[]> {
  const out: Urgent[] = [];
  /** `f` answers the number to tell, or null when all is well. */
  const look = async (id: AlertId, f: () => Promise<number | null>) => {
    try {
      const n = await f();
      if (n !== null) out.push({ id, text: ALERTS[id](n) });
    } catch (e) {
      console.error("[watch] urgent check failed:", id, errName(e));
    }
  };
  await look("publish", async () => {
    const [a, b] = [await publishHits({ from: now - HOUR, to: now }), await publishHits({ from: now - 25 * HOUR, to: now - HOUR })];
    const places = new Set(a.hits.map((h) => h.at)).size;
    if (!sharpRise(a.hits.length, b.hits.length, places)) return null;
    const usual = await publishHits({ from: now - 26 * HOUR, to: now - 23 * HOUR });
    return sharpRise(a.hits.length, b.hits.length, places, usual.hits.length) ? a.hits.length : null;
  });
  await look("chat", async () => {
    // The last hour that can be judged: a question of the last minutes may still get its answer.
    const end = now - TURN_MS;
    const [a, b] = await chatIn([{ from: end - HOUR, to: end }, { from: end - 25 * HOUR, to: end - HOUR }], now);
    const bad = (f: typeof a) => [...f.unanswered, ...f.errors.filter((e) => e.key !== "turnCut")];
    return sharpRise(bad(a).length, bad(b).length, new Set(bad(a).map((l) => l.tenantId)).size) ? bad(a).length : null;
  });
  await look("webhooks", async () => {
    const arrived = (hours: number, daysAgo: number) =>
      db.conversationMessage.count({ where: { direction: "INBOUND", createdAt: between({ from: now - hours * HOUR - daysAgo * DAY, to: now - daysAgo * DAY }), ...live } });
    // The longest stretch that was silent: it says the most.
    let silent = 0;
    for (const hours of SILENT_HOURS) {
      if ((await arrived(hours, 0)) > 0) break;
      silent = hours;
    }
    if (!silent) return null;
    const past: number[] = [];
    for (let d = 1; d <= 7; d++) past.push(await arrived(silent, d));
    return webhooksSilent(0, past) ? silent : null;
  });
  try {
    // The last full hour and the running one.
    for (const a of urgentRefusals(await refusalsIn(now - HOUR, now + HOUR))) {
      // A fault of our own was told the moment it happened: not a second time.
      const own = /^mcp_refused:(\S+) (\S+)$/.exec(a.key);
      // An "internal" may have been told under the write's own key.
      const keys = own ? [`mcp ${own[1]} ${own[2]}`, ...(own[2] === "internal" ? [`mcp ${own[1]} error`] : [])] : [];
      let told = false;
      for (const k of keys) told ||= await faultTold(k, now).catch(() => false);
      if (told) continue;
      out.push({ id: "mcp_refused", ...a });
    }
  } catch (e) {
    console.error("[watch] urgent check failed:", "mcp_refused", errName(e));
  }
  return out;
}

// ---------------------------------------------------------------- sending, once ----------------------------------------------------------------

/** The mail alone. "nobody": no address is set, the text is only in the log. */
async function deliver(subject: string, text: string): Promise<"sent" | "failed" | "nobody"> {
  const sent = await mailOwner(subject, text);
  if (sent === "nobody") console.log(`[watch] OPS_ALERT_EMAIL and PLATFORM_OWNER_EMAIL are not set, this is only here:\n${subject}\n${text}`);
  if (sent === "failed") console.error("[watch] the mail could not be sent, the next hour tries again");
  return sent;
}

/** An emergency goes all three ways. False when it reached nobody: the next hour tries again. */
async function alarm(tag: string, text: string): Promise<boolean> {
  const chat = await noteInChat(text).catch(() => null);
  const pushed = chat ? await pushOwner(chat, text, tag).catch(() => false) : false;
  const mail = await deliver("گیتواس، بەپەلە: پێویستە ئێستا سەیر بکرێت", text);
  return !!chat || pushed || mail === "sent";
}

const seen = async (key: string): Promise<boolean> => !!(await db.modelOverlay.findUnique({ where: { key }, select: { key: true } }));
/** True when this call wrote the row; false when it was there already. */
const write = async (key: string, data: Prisma.InputJsonObject = {}): Promise<boolean> => (await db.modelOverlay.createMany({ data: [{ key, kind: KIND, data }], skipDuplicates: true })).count === 1;

/** This server already knows the hour is taken: the other 59 calls cost nothing. */
let doneHour = "";

export async function tickWatch(now: number = Date.now()): Promise<"idle" | "ran" | "failed"> {
  try {
    const day = dayOf(now);
    const { hour } = baghdadClock(now);
    const hourKey = `watch:hour:${day}T${String(hour).padStart(2, "0")}`;
    if (doneHour === hourKey) return "idle";
    const mine = await write(hourKey);
    doneHour = hourKey;
    if (!mine) return "idle";
    // Sent first, remembered after: a server restart in between can repeat a mail, never lose one.
    for (const a of await urgentAlerts(now)) {
      const key = `watch:alert:${a.key ?? a.id}:${day}`;
      if (!(await seen(key)) && (await alarm(key, a.text))) await write(key);
    }
    await tellRepeats(now).catch((e) => console.error("[watch] the repeated faults were not told:", errName(e)));
    if (hour >= REPORT_FROM_HOUR && !(await seen(`watch:day:${day}`))) {
      const r = await dailyReport(now);
      // With no address the report is in the log and its counts are still kept for tomorrow's comparison.
      if ((await deliver(r.subject, r.text)) !== "failed") await write(`watch:day:${day}`, { counts: r.counts as Prisma.InputJsonObject });
      await db.modelOverlay.deleteMany({ where: { kind: KIND, createdAt: { lt: new Date(now - 14 * DAY) } } });
      await db.modelOverlay.deleteMany({ where: { kind: { in: FAULT_KINDS }, createdAt: { lt: new Date(now - 14 * DAY) } } });
      await purgeRefusals(now - 14 * DAY);
    }
    return "ran";
  } catch (e) {
    console.error("[watch] failed:", errName(e));
    return "failed";
  }
}
