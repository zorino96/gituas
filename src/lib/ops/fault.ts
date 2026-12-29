// A notice for every fault, at once: a chat thread of the platform owner (the lasting list), a push to the owner's devices and an e-mail.
//   reportFault()  fire and forget: it returns at once, never throws and never rejects.
// The first time a key is seen in a clock hour is told; the rest is only counted, and the hourly watch tells that total once (tellRepeats).
// It works on the production server only; FAULT_ALERTS=0 switches it off.
//
// Rows in ModelOverlay, deleted with the watch's after 14 days:
//   fault:<key>:<hour>                 kind "fault": the claim, the count (n), how many of them were told (told)
//   fault-slot:<what>:<period>:<i>     kind "fault-slot": one push or mail of the hour's or the day's allowance
import { AsyncLocalStorage } from "node:async_hooks";

import { db } from "@/lib/db";

import { within } from "./within";

export interface Fault {
  /** Short technical words that name the fault, without ids or values. The same fault always gives the same key. */
  key: string;
  /** One short plain Sorani sentence saying what did not work. */
  text: string;
  /** The workspace it happened in. */
  tenantId?: string;
  n?: number;
}

export const FAULT_KINDS = ["fault", "fault-slot"];
const PUSHES_PER_HOUR = 20;
const MAILS_PER_DAY = 12;
/** A stranger can make a browser fault happen, so those get only a part of the day's mails. */
const BROWSER_MAILS_PER_DAY = 3;
const KEYS_PER_HOUR = 60;
const FLUSH_MS = 30_000;
const DAY = 86_400_000;
const MAIL_SUBJECT = "گیتواس: هەڵەیەک ڕوویدا";
const MORE = "لەمە زیاتر ئێستا ئاگادارکردنەوەی تر نایەت، ئەوانی تر لە لیستی «هەڵەکانی گیتواس» چاوەڕێن.";
const OTHER = { key: "other faults", text: "هەڵەی جیاواز زۆرن لەم کاتژمێرەدا، هەندێکیان بە ناو تۆمار ناکرێن." };
/** A broken mailer is not reported by mail; the watch's own failed mail or push by neither, or it would feed itself. */
const NO_MAIL = /mailer|\[watch\].*(mail|push)/i;
const NO_PUSH = /\[watch\].*(mail|push)/i;

interface Seen {
  key: string;
  hour: string;
  /** Counted here and not yet written to the row. */
  pending: number;
  timer?: ReturnType<typeof setTimeout>;
  work: Promise<void>;
}
interface State {
  /** Set while this file works: whatever it does or logs there is never reported again. */
  quiet: AsyncLocalStorage<boolean>;
  seen: Map<string, Seen>;
  /** The next allowance slot to try, per period. */
  next: Map<string, number>;
}
// On globalThis: the server may load this file more than once (instrumentation and the routes are bundled apart).
const g = globalThis as typeof globalThis & { __gituasFaults?: State };
const state: State = (g.__gituasFaults ??= { quiet: new AsyncLocalStorage<boolean>(), seen: new Map(), next: new Map() });

export const faultsOn = (): boolean => process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build" && process.env.FAULT_ALERTS !== "0";

/** True inside this file's own work. */
export const reportingFault = (): boolean => !!state.quiet.getStore();

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const masked = (s: string): string =>
  s
    .replace(ANSI, "")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "link")
    .replace(/[^\s@"']+@[^\s@"']+/g, "address")
    .replace(/\b(?:[A-Za-z0-9_-]{40,}|(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,})\b/g, "id");

/** A key: addresses, links, long tokens and runs of digits are masked. A code like P2002 stays. */
export function scrubKey(s: string): string {
  return masked(String(s ?? ""))
    .replace(/\p{Nd}{5,}|(?<![A-Za-z\p{Nd}])\p{Nd}{2,}/gu, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .trim();
}
/** A sentence for the owner: the same, but only a number as long as a phone number is taken out. */
const scrubText = (s: string): string => masked(String(s ?? "")).replace(/\+?\p{Nd}(?:[ -]?\p{Nd}){6,}/gu, "#").trim().slice(0, 300);

const hourOf = (ms: number): string => new Date(ms).toISOString().slice(0, 13);
const rowKey = (key: string, hour: string): string => `fault:${key}:${hour}`;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function reportFault(f: Fault): void {
  try {
    if (!faultsOn() || state.quiet.getStore()) return;
    const now = Date.now();
    const hour = hourOf(now);
    let key = scrubKey(f.key);
    if (!key) return;
    let text = scrubText(f.text);
    const n = Number.isInteger(f.n) && f.n! > 0 ? Math.min(f.n!, 1_000_000) : 1;
    let distinct = 0;
    for (const [id, e] of state.seen) {
      if (e.hour === hour) distinct++;
      else if (!e.pending) state.seen.delete(id);
    }
    if (distinct >= KEYS_PER_HOUR && !state.seen.has(`${hour} ${key}`)) ({ key, text } = OTHER);
    const known = state.seen.get(`${hour} ${key}`);
    if (known) {
      known.pending += n;
      schedule(known);
      return;
    }
    const entry: Seen = { key, hour, pending: 0, work: Promise.resolve() };
    state.seen.set(`${hour} ${key}`, entry);
    entry.work = state.quiet.run(true, () => first(entry, { key, text, tenantId: f.tenantId, n }, now).catch(() => undefined));
  } catch {
    // a notice must never break what it reports
  }
}

/** The first of its kind in this process this hour: claim the row, and tell if the claim is ours. */
async function first(e: Seen, f: Fault & { n: number }, now: number): Promise<void> {
  const key = rowKey(e.key, e.hour);
  const data = { key: e.key, text: f.text, n: f.n, told: 0, sent: false, tenantId: f.tenantId ?? null };
  let claimed = false;
  try {
    if ((await within(db.modelOverlay.createMany({ data: [{ key, kind: "fault", data }], skipDuplicates: true }))).count !== 1) {
      // Another server, or this one before a restart, told it already.
      e.pending += f.n;
      schedule(e);
      return;
    }
    claimed = true;
  } catch {
    // the database may be the fault itself: the mail still goes
  }
  if (!(await tell(f, now)) || !claimed) return;
  await db.modelOverlay.update({ where: { key }, data: { data: { ...data, told: f.n, sent: true } } });
}

/** True when the fault reached somebody: the chat list, a device or a mail. */
async function tell(f: Fault & { n: number }, now: number): Promise<boolean> {
  const { noteInChat, pushOwner, mailOwner, shopName } = await import("./owner-notice");
  const clock = new Date(now + 3 * 3_600_000).toISOString().slice(11, 16);
  const about = [`جۆر: ${f.key}`, `کات: ${clock} (بەغدا)`, ...(f.n > 1 ? [`ژمارە: ${f.n}`] : [])];
  const shop = f.tenantId ? await within(shopName(f.tenantId)).catch(() => "") : "";
  // The shop's name goes into the owner's own chat and nowhere else.
  const chat = await within(noteInChat([f.text, ...about, ...(shop ? [`فرۆشگا: ${shop}`] : [])].join("\n"))).catch(() => null);
  let pushed = false;
  if (chat && !NO_PUSH.test(f.key)) {
    const slot = await take("push", hourOf(now), PUSHES_PER_HOUR);
    if (slot) pushed = await within(pushOwner(chat, slot.last ? `${f.text} ${MORE}` : f.text, f.key)).catch(() => false);
  }
  let mailed = false;
  if (!NO_MAIL.test(f.key)) {
    const day = hourOf(now).slice(0, 10);
    const slot = !f.key.startsWith("browser ") || (await take("browser-mail", day, BROWSER_MAILS_PER_DAY)) ? await take("mail", day, MAILS_PER_DAY) : null;
    if (slot) {
      const lines = [f.text, "", ...about, ...(f.tenantId ? [`شوێنی کار: ${f.tenantId}`] : []), ...(slot.last ? ["", MORE] : [])];
      mailed = (await mailOwner(MAIL_SUBJECT, lines.join("\n")).catch(() => "failed")) === "sent";
    }
  }
  return !!chat || pushed || mailed;
}

/** One of the period's allowance, or null when it is used up; `last` marks the last one. Without a database it is counted here. */
async function take(what: string, period: string, max: number): Promise<{ last: boolean } | null> {
  const prefix = `fault-slot:${what}:${period}`;
  for (let i = state.next.get(prefix) ?? 1; i <= max; i++) {
    let mine = true;
    try {
      mine = (await within(db.modelOverlay.createMany({ data: [{ key: `${prefix}:${i}`, kind: "fault-slot", data: {} }], skipDuplicates: true }))).count === 1;
    } catch {
      // counted in memory only
    }
    state.next.set(prefix, i + 1);
    if (mine) return { last: i === max };
  }
  return null;
}

function schedule(e: Seen): void {
  if (e.timer) return;
  e.timer = setTimeout(() => void flush(e), FLUSH_MS);
  e.timer.unref?.();
}

/** Writes what was counted since the last write: a burst costs one write in half a minute, not one per event. */
function flush(e: Seen): Promise<void> {
  if (e.timer) clearTimeout(e.timer);
  e.timer = undefined;
  e.work = state.quiet.run(true, () =>
    e.work
      .then(async () => {
        const n = e.pending;
        if (!n) return;
        e.pending = 0;
        const key = rowKey(e.key, e.hour);
        const row = await db.modelOverlay.findUnique({ where: { key }, select: { data: true } });
        const data = obj(row?.data);
        if (row) await db.modelOverlay.update({ where: { key }, data: { data: { ...data, n: num(data.n) + n } } });
      })
      .catch(() => undefined),
  );
  return e.work;
}

/** Whether this process has already taken this fault in the running hour. */
export const reportedThisHour = (key: string): boolean => state.seen.has(`${hourOf(Date.now())} ${scrubKey(key)}`);

/** Everything counted or on its way is written and sent. */
export async function flushFaults(): Promise<void> {
  await Promise.all([...state.seen.values()].map(flush));
}

/** Tests only: a fresh process. */
export function resetFaults(): void {
  for (const e of state.seen.values()) if (e.timer) clearTimeout(e.timer);
  state.seen.clear();
  state.next.clear();
}

/** Whether this fault was told at once in the running hour or the one before: the watch then leaves it out. */
export async function faultTold(key: string, now: number): Promise<boolean> {
  const k = scrubKey(key);
  for (const hour of [hourOf(now), hourOf(now - 3_600_000)]) {
    await state.seen.get(`${hour} ${k}`)?.work;
    const row = await db.modelOverlay.findUnique({ where: { key: rowKey(k, hour) }, select: { data: true } });
    if (obj(row?.data).sent === true) return true;
  }
  return false;
}

/** "Again N times", once, for the hours that are over. The hourly watch calls it. */
export async function tellRepeats(now: number): Promise<void> {
  if (!faultsOn()) return;
  await flushFaults();
  await state.quiet.run(true, async () => {
    const rows = await db.modelOverlay.findMany({ where: { kind: "fault", createdAt: { gte: new Date(now - 2 * DAY) } }, orderBy: { createdAt: "desc" }, take: 500 });
    const due = rows.flatMap((r) => {
      const data = obj(r.data);
      // The first notice counts as one telling; a fault nobody could be told about is counted from there too.
      const more = num(data.n) - Math.max(num(data.told), 1);
      return r.key.slice(-13) < hourOf(now) && more > 0 ? [{ row: r, data, more }] : [];
    });
    if (!due.length) return;
    due.sort((a, b) => b.more - a.more);
    const lines = ["دووبارەبوونەوەی هەڵەکان:", ...due.slice(0, 15).map((d) => `- ${String(d.data.key)}: ${d.more} جاری تر`)];
    if (due.length > 15) lines.push(`- ${due.length - 15} جۆری تر`);
    const text = lines.join("\n");
    const { noteInChat, pushOwner, mailOwner } = await import("./owner-notice");
    const chat = await noteInChat(text).catch(() => null);
    if (chat) {
      if (await take("push", hourOf(now), PUSHES_PER_HOUR)) await pushOwner(chat, "هەندێک هەڵە چەند جارێک دووبارە بوونەوە.", "fault-repeats").catch(() => false);
    } else if (!(await take("mail", hourOf(now).slice(0, 10), MAILS_PER_DAY)) || (await mailOwner(MAIL_SUBJECT, text)) !== "sent") return;
    for (const d of due) await db.modelOverlay.update({ where: { key: d.row.key }, data: { data: { ...d.data, told: num(d.data.n), sent: true } } });
  });
}
