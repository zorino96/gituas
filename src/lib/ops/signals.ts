// The daily watch, the part without a database: what is counted, when a number is worth telling, and the words of the report.
// Nothing here ever keeps a customer's or an owner's text: a hit is a short technical key and an id.

/** One thing that went wrong: `key` says which kind (a platform, a tool, a guard), `at` where (a workspace or thread id). */
export interface Hit {
  key: string;
  at?: string;
  /** How many this hit stands for (default 1). */
  n?: number;
}
export interface Count {
  n: number;
  at: string[];
}
export type Counts = Record<string, Count>;

/** Most serious first. `min`: below it a number is ordinary noise and is not named. `at`: what the ids of a hit are. */
export const SIGNALS = [
  { id: "publish", min: 2, at: "workspace", text: "پۆست بڵاو نەبووەوە" },
  { id: "mcp_refused", min: 1, at: "workspace", text: "داواکارییەکی بەرنامەی AI ڕەتکرایەوە" },
  { id: "chat_unanswered", min: 2, at: "thread", text: "پرسیاری چات بێ وەڵام مایەوە" },
  { id: "chat_error", min: 2, at: "thread", text: "وەڵامی چات بە هەڵە کۆتایی هات" },
  { id: "bot_silent", min: 5, at: "workspace", text: "وەڵامی ئۆتۆماتیکی هەڵکراوە و نامە هاتووە، بەڵام هیچ وەڵامێک نەنێردراوە (ژمارەی نامەکان بۆ هەر فرۆشگایەک)" },
  { id: "outbox", min: 3, at: "workspace", text: "وەڵامی ئۆتۆماتیکی نەنێردرا" },
  { id: "connection_ended", min: 1, at: "workspace", text: "بەستنەوەی هەژمار بەسەرچوو یان وەستا" },
  { id: "connect_unfinished", min: 2, at: "workspace", text: "بەستنەوەی هەژمار دەستی پێکرد و تەواو نەبوو" },
  { id: "chat_run", min: 2, at: "thread", text: "کارێک لە چاتەوە سەرنەکەوت" },
  { id: "repeat", min: 3, at: "thread", text: "هەمان نامە سێ جار یان زیاتر لە یەک چاتدا نووسراوە (لەوانەیە گیری خواردبێت)" },
  { id: "guard", min: 3, at: "thread", text: "پارێزەری چات وەڵامی چاک کردەوە" },
  { id: "signup_unconnected", min: 5, at: "workspace", text: "خۆیان تۆمار کرد بەڵام هیچ هەژمارێکیان نەبەستەوە" },
  { id: "invoice_unpaid", min: 1, at: "workspace", text: "داواکاریی پارەدان کرایەوە و پارە نەدرا" },
] as const;
export type SignalId = (typeof SIGNALS)[number]["id"];

const KEEP_IDS = 3;

/** Adds hits up per key, with the first few places. */
export function tally(hits: readonly Hit[]): Counts {
  const out: Counts = {};
  for (const h of hits) {
    const c = (out[h.key] ??= { n: 0, at: [] });
    c.n += h.n ?? 1;
    if (h.at && c.at.length < KEEP_IDS && !c.at.includes(h.at)) c.at.push(h.at);
  }
  return out;
}

export interface Finding {
  signal: SignalId;
  key: string;
  n: number;
  before: number;
  at: string[];
}

/** Only what is new or worse than the day before and not below its threshold: most serious signal first, then the biggest rise. */
export function findings(cur: Partial<Record<SignalId, Counts>>, before: Partial<Record<SignalId, Record<string, number>>>): Finding[] {
  return SIGNALS.flatMap((s) =>
    Object.entries(cur[s.id] ?? {})
      .map(([key, c]) => ({ signal: s.id, key, n: c.n, before: before[s.id]?.[key] ?? 0, at: c.at }))
      .filter((f) => f.n >= s.min && f.n > f.before)
      .sort((a, b) => b.n - b.before - (a.n - a.before)),
  );
}

export interface ChatLine {
  threadId: string;
  seq: number;
  content: string;
  at: number;
  tenantId: string;
}

/** Spaces, punctuation and letter case do not make a message a different one. */
export const sameWords = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** "yes", "go on": a short answer is said many times in a healthy chat. */
const SHORT = 10;

/**
 * What went wrong in the chat in [from, to): questions with no closing answer, answers that are one of the fixed "I could not" sentences,
 * and the same message sent again and again in one thread. `users` and `closings` (answers without tool calls) must reach past `to`, so a
 * question asked just before it finds its answer. `buttons` are the shortcut labels: tapping one again is not being stuck.
 */
export function chatFaults(
  users: readonly ChatLine[],
  closings: readonly ChatLine[],
  o: { from: number; to: number; errorTexts: Readonly<Record<string, readonly string[]>>; buttons?: ReadonlySet<string> },
): { unanswered: ChatLine[]; errors: (ChatLine & { key: string })[]; repeats: Hit[]; questions: number; answers: number } {
  const inside = (l: ChatLine) => l.at >= o.from && l.at < o.to;
  const byThread = (lines: readonly ChatLine[]) => {
    const m = new Map<string, ChatLine[]>();
    for (const l of lines) {
      const of = m.get(l.threadId);
      if (of) of.push(l);
      else m.set(l.threadId, [l]);
    }
    for (const of of m.values()) of.sort((a, b) => a.seq - b.seq);
    return m;
  };
  const answersOf = byThread(closings);
  const unanswered: ChatLine[] = [];
  const repeats: Hit[] = [];
  let questions = 0;
  for (const [threadId, asked] of byThread(users)) {
    const answers = answersOf.get(threadId) ?? [];
    const said = new Map<string, number>();
    asked.forEach((u, i) => {
      if (!inside(u)) return;
      questions++;
      const next = asked[i + 1]?.seq ?? Infinity;
      if (!answers.some((a) => a.seq > u.seq && a.seq < next)) unanswered.push(u);
      const words = sameWords(u.content);
      if (words.length >= SHORT && !o.buttons?.has(words)) said.set(words, (said.get(words) ?? 0) + 1);
    });
    const most = Math.max(0, ...said.values());
    if (most >= 3) repeats.push({ key: threadId, n: most });
  }
  const closed = closings.filter(inside);
  const errors = closed.flatMap((a) => {
    const key = Object.entries(o.errorTexts).find(([, texts]) => texts.some((t) => a.content.trim().endsWith(t)))?.[0];
    return key ? [{ ...a, key }] : [];
  });
  return { unanswered, errors, repeats, questions, answers: closed.length };
}

/** Shops whose automatic replies are on and sent nothing although messages came: one hit per message, keyed by the shop. */
export function silentBots(inbound: readonly { storeId: string; tenantId: string }[], answeredStores: ReadonlySet<string>): Hit[] {
  return inbound.filter((m) => !answeredStores.has(m.storeId)).map((m) => ({ key: m.storeId, at: m.tenantId }));
}

export interface ConnectTry {
  tenantId: string;
  provider: string;
  at: number;
}
/** Connections started and never finished, one per workspace and platform: a later success of the same platform means it worked out. */
export function unfinishedConnects(tries: readonly ConnectTry[], done: readonly ConnectTry[]): Hit[] {
  const left = tries.filter((t) => !done.some((d) => d.tenantId === t.tenantId && d.provider === t.provider && d.at >= t.at));
  return [...new Map(left.map((t) => [`${t.tenantId} ${t.provider}`, { key: t.provider, at: t.tenantId }])).values()];
}

/** A post the clock tried again within this long is one post, not several (scheduled-run.ts: all its pauses fit in it). */
export const TRIED_AGAIN_MS = 30 * 60_000;
export interface Attempt {
  tenantId: string;
  target: string;
  /** Null when the row does not say which account. */
  account: string | null;
  at: number;
}
/** True when the same post went to the same account again soon after: that later answer is the one that counts. */
export function triedAgain(a: Attempt, later: readonly Attempt[]): boolean {
  return later.some((b) => b.tenantId === a.tenantId && b.target === a.target && (!a.account || !b.account || a.account === b.account) && b.at > a.at && b.at - a.at <= TRIED_AGAIN_MS);
}

/**
 * A sharp rise: at least five in the last hour, three times the usual hour of the day before, twice what the same time of yesterday brought
 * (two shops whose broken accounts fail at their posting hour every day are not news), and in two places or more (one shop with a broken
 * account is for the daily report, not for an alarm).
 */
export function sharpRise(lastHour: number, dayBefore: number, places: number, sameTimeYesterday = 0): boolean {
  return lastHour >= 5 && places >= 2 && lastHour >= 3 * (dayBefore / 24) && lastHour >= 2 * sameTimeYesterday;
}

/**
 * Nothing arrived now although this stretch of the day normally brings at least twenty messages (the median of the days before). Fewer proves
 * nothing: buyers write several messages in a row, so a healthy day with a few dozen messages has silent hours of its own.
 */
export function webhooksSilent(now: number, daysBefore: readonly number[]): boolean {
  const sorted = [...daysBefore].sort((a, b) => a - b);
  return now === 0 && sorted.length > 0 && sorted[Math.floor(sorted.length / 2)] >= 20;
}

export const MAIN_NUMBERS = {
  published: "پۆستی بڵاوکراوە",
  questions: "پرسیار لە چات",
  answers: "وەڵامی چات",
  inbound: "نامە و کۆمێنتی کڕیاران",
  replies: "وەڵامی ئۆتۆماتیکی نێردراو",
  signups: "خۆتۆمارکردنی نوێ",
  connected: "لەوانە هەژماریان بەستەوە",
  paid: "پارەدان",
  refused: "داواکاریی ڕەتکراوەی بەرنامەی AI",
} as const;
export type MainNumbers = Record<keyof typeof MAIN_NUMBERS, { now: number; before: number }>;

const PLACE = { workspace: "شوێنی کار", thread: "چات" } as const;
const MAX_PER_SIGNAL = 8;

/** The report in plain Sorani: counts, technical names and ids only. `unread`: checks that could not run, so silence is never mistaken for health. */
export function reportOf(i: { day: string; found: readonly Finding[]; main: Partial<MainNumbers>; unread: readonly string[] }): { subject: string; text: string } {
  const lines = [`گیتواس، ڕاپۆرتی ڕۆژی ${i.day}`, "", i.found.length ? "نوێ یان خراپتر لە دوێنێ، گرنگترین لە سەرەوە:" : "هیچ کێشەیەکی نوێ یان خراپتر لە دوێنێ نەدۆزرایەوە."];
  let no = 0;
  for (const s of SIGNALS) {
    const of = i.found.filter((f) => f.signal === s.id);
    if (!of.length) continue;
    lines.push("", `${++no}. ${s.text}`);
    for (const f of of.slice(0, MAX_PER_SIGNAL)) lines.push(`- ${f.key}: ${f.n} (دوێنێ ${f.before})${f.at.length ? `، ${PLACE[s.at]}: ${f.at.join(" ")}` : ""}`);
    if (of.length > MAX_PER_SIGNAL) lines.push(`- ${of.length - MAX_PER_SIGNAL} دانەی تر`);
  }
  lines.push("", "ژمارە سەرەکییەکانی 24 کاتژمێری ڕابردوو (لە کەوانەدا: ڕۆژی پێشوو):");
  for (const [k, label] of Object.entries(MAIN_NUMBERS)) {
    const v = i.main[k as keyof MainNumbers];
    if (v) lines.push(`${label}: ${v.now} (${v.before})`);
  }
  if (i.unread.length) lines.push("", `ئەمانە نەتوانرا بپشکنرێن: ${i.unread.join(", ")}`);
  const subject = i.found.length ? `گیتواس: ${i.found.length} کێشەی نوێ یان خراپتر` : i.unread.length ? "گیتواس: پشکنینی ڕۆژانە تەواو نەبوو" : "گیتواس: هیچ کێشەیەکی نوێ نییە";
  return { subject, text: lines.join("\n") };
}

export const ALERTS = {
  publish: (n: number) => `لە کاتژمێری ڕابردوودا ${n} پۆست بڵاو نەبووەوە. ئەمە زۆر زیاترە لە ئاسایی.`,
  chat: (n: number) => `لە کاتژمێری ڕابردوودا ${n} پرسیاری چات وەڵامی دروستیان وەرنەگرت. ئەمە زۆر زیاترە لە ئاسایی.`,
  webhooks: (hours: number) => `لە ${hours} کاتژمێری ڕابردوودا هیچ نامە یان کۆمێنتێکی کڕیاران نەگەیشتووە، بەڵام لەم کاتەدا ئاسایی نامە دێت. لەوانەیە پەیوەندی لەگەڵ مێتا پچڕابێت.`,
} as const;
export type AlertId = keyof typeof ALERTS;

/** One count of MCP calls turned back: which tool, which refusal, in which workspace, in which hour. */
export interface Refusal {
  tool: string;
  name: string;
  tenantId: string;
  hour: string;
  n: number;
}
/** The ordinary path of a call (no permission, nothing connected, a plan limit, coming soon): counted, never named as a fault. */
const ORDINARY = new Set(["scope", "role", "notConnected", "limit", "soon", "rate", "burst"]);
/** Refusals that nothing the person or the app did can cause. */
export const OURS = new Set(["internal", "crashed", "storyNotApplied", "carouselNotApplied"]);
const ARGS = "arguments at ";
const SAME_FIELD_IN_AN_HOUR = 3;

export const refusalHits = (rows: readonly Refusal[]): Hit[] => rows.filter((r) => !ORDINARY.has(r.name)).map((r) => ({ key: `${r.tool} ${r.name}`, at: r.tenantId, n: r.n }));

/** What cannot wait for the morning: a fault of ours at once, and one tool turned back at one argument three times in one hour. */
export function urgentRefusals(rows: readonly Refusal[]): { key: string; text: string }[] {
  const ours = tally(rows.filter((r) => OURS.has(r.name)).map((r) => ({ key: `${r.tool} ${r.name}`, at: r.tenantId, n: r.n })));
  // "unfit" is the same kind of refusal, from the step behind the tool, which names no argument.
  const fields = tally(
    rows.flatMap((r) => {
      const of = r.name === "unfit" ? [""] : r.name.startsWith(ARGS) ? r.name.slice(ARGS.length).split(", ") : [];
      return of.map((field) => ({ key: `${r.tool} ${field} ${r.hour}`, at: r.tenantId, n: r.n }));
    }),
  );
  const where = (at: readonly string[]) => `\n${PLACE.workspace}: ${at.join(" ")}`;
  const out = new Map<string, string>();
  for (const [key, c] of Object.entries(ours)) {
    const [tool, name] = key.split(" ");
    out.set(key, `${tool} لە بەرنامەی AI ـەوە ${c.n} جار ڕەتکرایەوە (${name}). ئەمە هەڵەی خۆمانە، پێویستە چاک بکرێت.${where(c.at)}`);
  }
  for (const [k, c] of Object.entries(fields)) {
    if (c.n < SAME_FIELD_IN_AN_HOUR) continue;
    // "the top level" has spaces: the tool is the first word, the hour the last.
    const words = k.split(" ");
    const [tool, field] = [words[0], words.slice(1, -1).join(" ")];
    out.set(`${tool} args ${field}`, `${tool} لە یەک کاتژمێردا ${c.n} جار ڕەتکرایەوە لەبەر ${field ? `خانەی ${field}` : "زانیاریی نەگونجاو"}. لەوانەیە هەڵەی خۆمان بێت.${where(c.at)}`);
  }
  return [...out].map(([key, text]) => ({ key: `mcp_refused:${key}`, text }));
}
