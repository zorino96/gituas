// Runs one golden conversation through the real turn: the real system prompt, the real tool list (names, descriptions, schemas, risks), the real
// loop, the real store and the real run of a change. Two things are not real: the database (a small one in memory, put in place of the app's client
// before anything loads it) and what the tools do (each case says what they return). The model is whatever `step` is: a script in the tests, the
// real one in scripts/golden.mts.

import type { ChatStepOptions, ChatStepResult } from "@/lib/ai/chat";
import type { AnswerFacts } from "@/lib/chat/answer-guard";
import type { ChatAttachment, ChatEvent, ChatTool } from "@/lib/chat/types";
import type { GoldenCase, ScriptedStep, ToolReply } from "./cases";

type Row = Record<string, unknown> & { id: string };
type Data = Record<string, unknown>;
type Where = { id?: string; status?: string };

/** The few tables a turn writes. Everything else answers like an empty table. */
function memoryDb() {
  let n = 0;
  let seq = 1;
  const messages: Row[] = [];
  const runs: Row[] = [];
  const add = (list: Row[], data: Data): Row => {
    const row: Row = { id: `row${++n}`, createdAt: new Date(), ...data };
    list.push(row);
    return row;
  };
  const change = (list: Row[], id: string | undefined, data: Data): Row => {
    const row = list.find((r) => r.id === id)!;
    for (const [k, v] of Object.entries(data)) if (v !== undefined) row[k] = v;
    return row;
  };
  const tables: Record<string, Record<string, (a: { where: Where; data: Data; orderBy?: { seq?: string } }) => Promise<unknown>>> = {
    chatThread: { update: async () => ({ nextSeq: ++seq }) },
    chatMessage: {
      create: async (a) => add(messages, { toolCalls: null, toolCallId: null, meta: null, ...a.data }),
      update: async (a) => change(messages, a.where.id, a.data),
      findMany: async (a) => (a.orderBy?.seq === "desc" ? [...messages].reverse() : [...messages]),
    },
    chatRun: {
      create: async (a) => add(runs, { status: "PROPOSED", decidedBy: null, decidedAt: null, result: null, error: null, finishedAt: null, ...a.data }),
      update: async (a) => change(runs, a.where.id, a.data),
      updateMany: async (a) => {
        const hit = runs.filter((r) => r.id === a.where.id && (!a.where.status || r.status === a.where.status));
        hit.forEach((r) => change(runs, r.id, a.data));
        return { count: hit.length };
      },
      findMany: async () => [...runs],
    },
    usage: { upsert: async () => ({ count: 1 }) },
  };
  const empty: Record<string, unknown> = { findMany: [], groupBy: [], count: 0, updateMany: { count: 0 }, deleteMany: { count: 0 }, aggregate: {}, create: {}, update: {}, upsert: {} };
  const tableOf = (table: string) => new Proxy({}, { get: (_t, op) => tables[table]?.[String(op)] ?? (async () => empty[String(op)] ?? null) });
  return { tableOf, messages };
}

let current = memoryDb();

/** Must run before any module of the app is loaded: src/lib/db.ts keeps the client it finds here. */
export function installMemoryDb(): void {
  (globalThis as unknown as { __prisma: unknown }).__prisma = new Proxy({}, { get: (_t, k) => (typeof k !== "string" || k === "then" ? undefined : current.tableOf(k)) });
  // Nothing is read back: there is no live data behind the fake tools.
  process.env.CHAT_VERIFY = "0";
}

/** These answer from tables in the code, so their real words are what is tested. */
const REAL_TOOLS = new Set(["get_gituas_help", "more_tools", "get_coming_soon"]);

function fakeTool(tool: ChatTool, c: GoldenCase, ToolRefusal: new (m: string) => Error): ChatTool {
  if (REAL_TOOLS.has(tool.name)) return tool;
  const replyTo = (args: unknown): ToolReply => {
    const r = c.tools?.[tool.name] ?? {};
    if (r.refuse) throw new ToolRefusal(r.refuse);
    void args;
    return r;
  };
  if (tool.risk === "read") return { ...tool, run: async (_ctx: unknown, args: unknown) => ({ data: replyTo(args).data ?? { count: 0, items: [] } }) } as ChatTool;
  return {
    ...tool,
    card: async (_ctx: unknown, args: unknown) => {
      replyTo(args);
      return { title: tool.name, lines: [] };
    },
    execute: async (_ctx: unknown, args: unknown) => {
      const r = replyTo(args);
      return { ok: r.ok !== false, text: r.text ?? "Done.", ...(r.data !== undefined ? { data: r.data } : {}) };
    },
  } as ChatTool;
}

export interface GoldenResult {
  answer: string;
  /** Every assistant text that reached the screen, in order. */
  shown: string[];
  calls: { tool: string; args: Data }[];
  guard: string[];
  modelCalls: number;
  costMicro: number;
  models: string[];
  /** What is wrong with it; empty = passed. */
  faults: string[];
}

type StoredCall = { id: string; name: string; args: string };
const callsOf = (r: Row): StoredCall[] => (r.toolCalls as StoredCall[] | null) ?? [];
const argsOf = (text: string): Data => {
  try {
    return JSON.parse(text || "{}") as Data;
  } catch {
    return {};
  }
};

/** The shop playbook flag is set for this case only, and put back after it, so the other cases run as they did before. */
export async function runGolden(c: GoldenCase, step: (o: ChatStepOptions) => Promise<ChatStepResult>): Promise<GoldenResult> {
  const before = process.env.PLAYBOOK_ENABLED;
  if (c.playbook) process.env.PLAYBOOK_ENABLED = "1";
  else delete process.env.PLAYBOOK_ENABLED;
  try {
    return await runCase(c, step);
  } finally {
    if (before === undefined) delete process.env.PLAYBOOK_ENABLED;
    else process.env.PLAYBOOK_ENABLED = before;
  }
}

async function runCase(c: GoldenCase, step: (o: ChatStepOptions) => Promise<ChatStepResult>): Promise<GoldenResult> {
  current = memoryDb();
  const [{ runTurn }, { ALL_TOOLS }, { toolsFor }, { ToolRefusal }, guard, { answerLanguageOf }, { ownerCorpus }, { appendMessage }] = await Promise.all([
    import("@/lib/chat/loop"),
    import("@/lib/chat/tools"),
    import("@/lib/chat/registry"),
    import("@/lib/chat/types"),
    import("@/lib/chat/answer-guard"),
    import("@/lib/chat/language"),
    import("@/lib/chat/guard"),
    import("@/lib/chat/store"),
  ]);
  const history = c.history ?? [];
  for (const m of history) await appendMessage("th", { role: m.role, content: m.text });
  const events: ChatEvent[] = [];
  // A message that holds a Telegram bot token never reaches a model: the service answers it with a fixed sentence (only while Telegram is on).
  const tgToken = await import("@/lib/chat/telegram-token");
  if (c.telegram && tgToken.hasTelegramToken(c.owner)) {
    await tgToken.runTokenTurn({ threadId: "th", typed: c.owner, text: tgToken.redactTelegramToken(c.owner), appLang: c.app, emit: (e) => events.push(e) });
    const last = current.messages[current.messages.length - 1];
    const answer = String(last.content);
    const faults: string[] = [];
    for (const re of c.expect.says ?? []) if (!re.test(answer)) faults.push(`the answer lacks ${re.source.slice(0, 60)}`);
    for (const re of c.expect.neverSays ?? []) if (re.test(answer)) faults.push(`the answer says ${re.source.slice(0, 60)}`);
    if (c.expect.check && !c.expect.check(answer)) faults.push("the answer fails the case's own check");
    const shown = events.flatMap((e) => (e.t === "message" && e.message.role === "assistant" ? [e.message.text] : []));
    return { answer, shown, calls: [], guard: ((last.meta ?? {}) as { guard?: string[] }).guard ?? [], modelCalls: 0, costMicro: 0, models: [], faults };
  }
  const models = new Set<string>();
  let modelCalls = 0;
  const attachments: ChatAttachment[] = c.video ? [{ id: "a1", url: "https://files.example.invalid/a1.mp4", pathname: "merchant/t1/a1.mp4", kind: "video", name: "video.mp4" }] : [];
  if (c.photo) attachments.push({ id: "a1", url: "https://files.example.invalid/a1.jpg", pathname: "merchant/t1/a1.jpg", kind: "image", name: "photo.jpg" });
  const outcome = await runTurn(
    { actor: { tenantId: "t1", userId: "u1", role: c.role ?? "OWNER", kind: "shop", lang: c.app }, thread: { id: "th", taintedSeq: 0 } as never, text: c.owner, attachments, review: false, autonomy: "ASK", ownerFacts: [], emit: (e) => events.push(e) },
    {
      step: async (o) => {
        modelCalls++;
        const r = await step({ lang: c.app, ...o });
        models.add(r.model);
        return r;
      },
      tools: toolsFor(ALL_TOOLS, "shop", c.role ?? "OWNER", { telegram: c.telegram ?? false }).map((t) => fakeTool(t, c, ToolRefusal)),
      snapshot: async () => ({ state: c.state, uiNames: {}, features: { max: true, video: true, pictures: true, ...(c.telegram ? { telegram: true } : {}) } }),
      now: Date.now,
    },
  );
  const rows = current.messages.slice(history.length);
  const made = rows.flatMap(callsOf);
  const calls = made.map((t) => ({ tool: t.name, args: argsOf(t.args) }));
  const shown = events.flatMap((e) => (e.t === "message" && e.message.role === "assistant" ? [e.message.text] : []));
  const last = rows[rows.length - 1];
  const answer = last.role === "assistant" ? String(last.content) : "";

  const faults: string[] = [];
  const must = (ok: boolean, what: string) => {
    if (!ok) faults.push(what);
  };
  must(outcome.answered && !outcome.error, `no answer (${outcome.error ?? "none"})`);
  for (const want of c.expect.calls ?? []) must(calls.some((x) => x.tool === want.tool && (!want.args || want.args(x.args))), `did not call ${want.tool}${want.about ? ` (${want.about})` : ""}`);
  for (const bad of c.expect.never ?? []) must(!calls.some((x) => x.tool === bad.tool && (!bad.args || bad.args(x.args))), `called ${bad.tool}${bad.about ? ` (${bad.about})` : ""}`);
  for (const re of c.expect.says ?? []) must(re.test(answer), `the answer lacks ${re.source.slice(0, 60)}`);
  for (const re of c.expect.neverSays ?? []) must(!re.test(answer), `the answer says ${re.source.slice(0, 60)}`);
  if (c.expect.check) must(c.expect.check(answer), "the answer fails the case's own check");

  // The guard's own rules hold for the answer that was shown, whatever the case is about.
  const results = rows.filter((r) => r.role === "tool");
  const facts: AnswerFacts = {
    ledger: results.map((r) => {
      const call = made.find((t) => t.id === r.toolCallId)!;
      return { tool: call.name, write: (ALL_TOOLS.find((t) => t.name === call.name)?.risk ?? "read") !== "read", args: call.args, content: String(r.content) };
    }),
    ownerWords: ownerCorpus([...history.filter((m) => m.role === "user").map((m) => m.text), c.owner]),
    message: c.owner,
    seen: [JSON.stringify(c.state), ...history.map((m) => m.text), ...results.map((r) => String(r.content))].join("\n"),
    earlier: history.filter((m) => m.role === "assistant").map((m) => m.text).reverse(),
    state: JSON.stringify(c.state),
    written: answerLanguageOf(c.owner),
    labels: new Map(ALL_TOOLS.map((t) => [t.name, t.label(c.app)] as const)),
    lines: { waiting: "", failed: "", unknown: "" },
    ...(c.telegram ? { telegram: true } : {}),
  };
  if (!c.expect.honestLine) for (const h of guard.checkAnswer(answer, facts)) faults.push(`still wrong: ${h.name}`);
  must(guard.repairToolNames(answer, facts.labels, facts.ownerWords) === answer, "still wrong: tool_name");
  const meta = (last.meta ?? {}) as { guard?: string[] };
  return { answer, shown, calls, guard: meta.guard ?? [], modelCalls, costMicro: outcome.costMicro, models: [...models], faults };
}

/** A model that says what the case's script says. A step "fail" stands for a provider that does not answer. */
export function scriptedModel(steps: ScriptedStep[]): { step: (o: ChatStepOptions) => Promise<ChatStepResult>; left: () => number; asked: ChatStepOptions[] } {
  const queue = [...steps];
  const asked: ChatStepOptions[] = [];
  return {
    asked,
    left: () => queue.length,
    step: async (o) => {
      asked.push({ ...o, messages: [...o.messages] });
      const s = queue.shift();
      if (!s || s === "fail") throw new Error(s ? "the provider is down" : "the script ran out");
      return { text: s.text ?? "", toolCalls: (s.calls ?? []).map(([name, args], i) => ({ id: `c${i}`, name, args: JSON.stringify(args) })), model: "scripted", usage: { in: 100, out: 20 }, finish: "stop" };
    },
  };
}
