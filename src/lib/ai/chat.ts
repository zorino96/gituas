// One model call WITH tools, for the chat. Where completeJson asks for a JSON object, this sends the conversation as messages
// and the tools as native function definitions (the OpenAI format all our providers speak), and reads back the text and the
// tool calls the model made. The providers are tried in the same order as everywhere else (AI_ORDER), each once, with the same
// 90 s cooling for a provider that failed; every call is metered against the workspace's allowance.
//
// Probed on 2026-10-19 (/api/cron/ai-models {tools:true}): native tool calls and a tool-result round trip work on Anthropic's
// compatible endpoint, the gateway's Haiku and its free DeepSeek, GLM and LongCat models, and on DeepSeek's own two models.
// The gateway answers in server-sent events even when stream:false, so both shapes are read.

import { randomUUID } from "node:crypto";

import type { Lang } from "@/lib/i18n/lang";

import { altConfigured, altHeaders, altModels } from "./alt";
import { deepseekConfigured, deepseekModel } from "./deepseek";
import { kurdggConfigured, kurdggHeaders, partsText } from "./kurdgg";
import { billedCostUsd } from "./billed";
import { chooseTier, recordCostUsd, recordSpend, type Meter } from "./meter";
import { deepseekMicroUsd, estimateTokens, microUsd, modelFor, toolTokens } from "./models";
import { cleanModel, isFreeOpenrouterModel, mayUseOpenrouter, openrouterConfigured, openrouterExtra, openrouterHeaders, OPENROUTER_URL, readCostUsd } from "./openrouter";
import { AiUnavailable, coolStep, kurdishOrder, mainOrder, stepCooling } from "./provider";
import { ScreenBlocked } from "./screen";
import { screenChatMessages } from "./screen-chat";

export { billedCostUsd };

/** A part of a user message that carries more than text (OpenAI format; OpenRouter reads "file" parts with its file parser). */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { filename: string; file_data: string } };

export type ChatMsg =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ModelToolCall {
  id: string;
  name: string;
  /** The arguments exactly as the model wrote them (a JSON text; parsed and checked by the caller). */
  args: string;
}

export interface ChatStepResult {
  text: string;
  toolCalls: ModelToolCall[];
  /** Which provider and model answered, for the log and the message's meta. */
  model: string;
  usage: { in: number; out: number };
  finish: string | null;
  /**
   * What the provider billed for this reply, in USD (OpenRouter's usage.cost). Only set for a provider that bills per call:
   * null when it did not say (the step then books a cautious list-price estimate), undefined for every other provider.
   */
  costUsd?: number | null;
}

/** The allowance is used up (chat stops at the optional share of it). */
export class AllowanceExhausted extends Error {
  constructor() {
    super("the AI allowance is used up");
    this.name = "AllowanceExhausted";
  }
}

/** A reply that arrived (and was paid for) but had neither text nor a tool call. */
class EmptyChatReply extends Error {
  /** `unbilled`: a billed provider's reply that carried no usage and no cost at all (a failure it did not bill): nothing is booked. */
  constructor(readonly usage: { in: number; out: number }, readonly costUsd?: number | null, readonly unbilled = false) {
    super("empty reply");
    this.name = "EmptyChatReply";
  }
}

/** One try's time limit (before it is cut to what the caller's deadline leaves). */
const STEP_TIMEOUT_MS = 28_000;
/** A try is not started with less time than this. */
const MIN_TRY_MS = 4_000;
/** Thinking models spend part of the cap on thinking; the cap must leave room for the answer and its tool calls. */
const MAX_TOKENS = 3_500;
const DEFAULT_BASE = "https://api.kurd.gg/v1";
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";

interface Target {
  /** Cooling key. */
  key: string;
  url: string;
  headers: Record<string, string>;
  model: string;
  extra: Record<string, unknown>;
  /** The provider reports what each call cost (usage.cost, USD): the call is booked at that, not at list prices. */
  billed?: boolean;
}

function mainTarget(): Target | null {
  if (!kurdggConfigured()) return null;
  const base = (process.env.KURDGG_BASE_URL?.trim() || DEFAULT_BASE).replace(/\/$/, "");
  // No temperature for any provider: tool calls do not need it, and Anthropic's own models refuse it.
  return { key: "main", url: `${base}/chat/completions`, headers: kurdggHeaders(), model: modelFor("haiku"), extra: {} };
}

function deepseekTarget(): Target | null {
  if (!deepseekConfigured()) return null;
  return {
    key: "deepseek",
    url: DEEPSEEK_URL,
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY!.trim()}`, "Content-Type": "application/json" },
    model: deepseekModel(false),
    // The fast model answers straight away; thinking would spend the cap and need its reasoning passed back between steps.
    extra: { thinking: { type: "disabled" } },
  };
}

function altTarget(model: string): Target | null {
  if (!altConfigured()) return null;
  const base = process.env.ALT_AI_BASE_URL!.trim().replace(/\/$/, "");
  return { key: `alt:${model}`, url: `${base}/chat/completions`, headers: altHeaders(), model, extra: {} };
}

/** An OpenRouter model the user chose for this chat. Only built when OpenRouter is switched on (a key is set). */
function openrouterTarget(model: string | undefined, scope: string | undefined): Target | null {
  const m = cleanModel(model);
  if (!m || !openrouterConfigured()) return null;
  return { key: `or:${m}`, url: OPENROUTER_URL, headers: openrouterHeaders(), model: m, extra: openrouterExtra(scope, m), billed: true };
}

/**
 * The free open models of the gateway ("oc/...") and OpenRouter's ":free" variants: a free endpoint can keep what it is sent,
 * so a buyer's words never go to them.
 */
export const isFreeModel = (model: string): boolean => model.startsWith("oc/") || isFreeOpenrouterModel(model);

/**
 * The providers to try, in the owner's order (AI_ORDER); whatever the order leaves out still follows it. A chosen OpenRouter model
 * (with OpenRouter switched on) goes first; without one the list is exactly what it was.
 */
export function chatTargets(order: string[] = mainOrder(), allowFree = true, chosen?: { model?: string; scope?: string }): Target[] {
  const out: Target[] = [];
  const add = (t: Target | null) => {
    if (t && (allowFree || !isFreeModel(t.model)) && !out.some((x) => x.key === t.key)) out.push(t);
  };
  if (chosen?.model) add(openrouterTarget(chosen.model, chosen.scope));
  for (const step of order) {
    if (step === "main") add(mainTarget());
    else if (step === "deepseek") add(deepseekTarget());
    else if (step === "alt") altModels().forEach((m) => add(altTarget(m)));
    else if (step.startsWith("alt:")) add(altTarget(step.slice(4)));
  }
  add(mainTarget());
  add(deepseekTarget());
  altModels().forEach((m) => add(altTarget(m)));
  return out;
}

interface ReplyChunk {
  model?: string;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
  choices?: {
    finish_reason?: unknown;
    message?: { content?: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] };
    delta?: { content?: unknown; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: unknown } }[] };
  }[];
}

export interface ParsedReply {
  text: string;
  toolCalls: ModelToolCall[];
  finish: string | null;
  model: string | null;
  usage: { in: number; out: number } | null;
  /** usage.cost (USD) when the provider billed it in the reply (OpenRouter), else null. */
  costUsd: number | null;
}

const argText = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));

/**
 * The text and the tool calls of a reply, from a plain JSON body or from server-sent events (where the pieces of a call's
 * arguments arrive in fragments, joined here by the call's index).
 */
export function parseChatReply(raw: string): ParsedReply {
  let text = "";
  let finish: string | null = null;
  let model: string | null = null;
  let usage: ParsedReply["usage"] = null;
  let costUsd: number | null = null;
  const calls = new Map<number, { id?: string; name?: string; args: string }>();
  const readUsage = (u: ReplyChunk["usage"]) => {
    const a = Number(u?.prompt_tokens);
    const b = Number(u?.completion_tokens);
    if (Number.isFinite(a) && Number.isFinite(b) && a + b > 0) usage = { in: a, out: b };
    costUsd = readCostUsd(u?.cost) ?? costUsd;
  };
  const take = (c: ReplyChunk) => {
    model = c.model ?? model;
    readUsage(c.usage);
    const ch = c.choices?.[0];
    if (!ch) return;
    if (typeof ch.finish_reason === "string") finish = ch.finish_reason;
    text += partsText(ch.delta?.content ?? ch.message?.content);
    for (const [i, d] of (ch.delta?.tool_calls ?? []).entries()) {
      const at = typeof d.index === "number" ? d.index : i;
      const cur = calls.get(at) ?? { args: "" };
      if (d.id) cur.id = d.id;
      if (d.function?.name) cur.name = d.function.name;
      cur.args += argText(d.function?.arguments);
      calls.set(at, cur);
    }
    for (const [i, d] of (ch.message?.tool_calls ?? []).entries()) {
      calls.set(1000 + i, { id: d.id, name: d.function?.name, args: argText(d.function?.arguments) });
    }
  };
  // OpenRouter opens a stream with a comment line (": OPENROUTER PROCESSING"), so a leading ":" counts as a stream too.
  if (/^\s*(data:|:)/.test(raw)) {
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        take(JSON.parse(payload) as ReplyChunk);
      } catch {
        // a keep-alive or comment line
      }
    }
  } else {
    try {
      take(JSON.parse(raw) as ReplyChunk);
    } catch {
      // not JSON: no text, no calls
    }
  }
  const toolCalls = [...calls.entries()]
    .sort((x, y) => x[0] - y[0])
    // A provider that sends no id gets a random one: a position ("call_1") repeats in every step and turn.
    .map(([, c]) => ({ id: c.id || `call_${randomUUID().replace(/-/g, "")}`, name: c.name ?? "", args: c.args }))
    .filter((c) => c.name);
  return { text: text.trim(), toolCalls, finish, model, usage, costUsd };
}

/**
 * The same conversation with the tool traffic written out as plain text, for a provider that refuses another provider's tool calls
 * in the history (DeepSeek's endpoint does). Nothing is lost for the model; only the protocol shape changes.
 */
export function flattenToolHistory(messages: ChatMsg[]): ChatMsg[] {
  const out: ChatMsg[] = [];
  for (const m of messages) {
    if (m.role === "assistant" && m.tool_calls?.length) {
      const calls = m.tool_calls.map((c) => `${c.function.name}(${c.function.arguments})`).join("; ");
      out.push({ role: "assistant", content: `${m.content ? `${m.content}\n` : ""}[I called: ${calls}]` });
    } else if (m.role === "tool") {
      out.push({ role: "user", content: `[Tool result ${m.tool_call_id}]\n${m.content}` });
    } else {
      out.push(m);
    }
  }
  return out;
}

/** Tokens of one image part (vision.ts: about 800) and the most a file part is counted as. */
const IMAGE_TOKENS = 800;
const FILE_TOKENS_MAX = 100_000;

/**
 * The estimate for a conversation's text. It is mostly English and JSON, which is 3 to 4 characters a token (3 leans high enough); letters of the
 * Arabic script (Kurdish, Arabic) keep the 2.3 of estimateTokens. Counting everything at 2.3 called a prompt of 78,000 tokens 100,000: it was
 * then shortened, or booked at the price of a long one, for nothing.
 */
function conversationTokens(text: string): number {
  let arabic = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x0600 && (c <= 0x077f || (c >= 0xfb50 && c <= 0xfeff))) arabic++;
  }
  return Math.ceil(arabic / 2.3 + (text.length - arabic) / 3);
}

/** A token estimate of a conversation that does not count base64 as text: a picture is about 800 tokens, a file by its size. */
export function messagesTokens(messages: ChatMsg[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.role === "user" && Array.isArray(m.content)) {
      for (const p of m.content) n += p.type === "text" ? conversationTokens(p.text) : p.type === "image_url" ? IMAGE_TOKENS : Math.min(FILE_TOKENS_MAX, Math.ceil(p.file.file_data.length / 8));
    } else {
      n += conversationTokens(JSON.stringify(m));
    }
  }
  return n;
}

/** The same conversation with every picture and file part dropped (the text part stays): for a provider that was not asked to read them. */
export function textOnlyMessages(messages: ChatMsg[]): ChatMsg[] {
  return messages.map((m) => (m.role === "user" && Array.isArray(m.content) ? { role: "user" as const, content: m.content.map((p) => (p.type === "text" ? p.text : "")).join("") } : m));
}

const hasToolTraffic = (messages: ChatMsg[]) => messages.some((m) => m.role === "tool");

async function request(t: Target, messages: ChatMsg[], tools: ChatToolSpec[], maxTokens: number, timeoutMs: number): Promise<ChatStepResult> {
  // Pictures and files go only to the OpenRouter model the user chose; every other provider (also after a fall-back) reads the text.
  if (!t.billed) messages = textOnlyMessages(messages);
  const res = await fetch(t.url, {
    method: "POST",
    headers: t.headers,
    body: JSON.stringify({ model: t.model, stream: false, max_tokens: maxTokens, ...(tools.length ? { tools, tool_choice: "auto" } : {}), messages, ...t.extra }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await res.text();
  if (!res.ok) {
    // Never echo the provider's free text: it can quote the request back.
    let code = "unknown";
    try {
      const b = JSON.parse(raw);
      code = b?.error?.type ?? b?.error?.code ?? code;
    } catch {
      /* not JSON */
    }
    throw new Error(`HTTP ${res.status} ${typeof code === "string" ? code.slice(0, 40) : "unknown"}`);
  }
  const r = parseChatReply(raw);
  const usage = r.usage ?? { in: messagesTokens(messages) + estimateTokens(JSON.stringify(tools)), out: estimateTokens(r.text + r.toolCalls.map((c) => c.args).join("")) };
  const costUsd = t.billed ? r.costUsd : undefined;
  if (!r.text && !r.toolCalls.length) throw new EmptyChatReply(usage, costUsd, !!t.billed && !r.usage && r.costUsd == null);
  return { text: r.text, toolCalls: r.toolCalls, model: `${t.key}/${r.model ?? t.model}`, usage, finish: r.finish, ...(t.billed ? { costUsd } : {}) };
}

/**
 * A cautious guess of what a call that timed out cost on a billed provider: the catalog's list price of the chosen model (the dearest
 * we know, Opus, when it is not listed), never the Haiku price an OpenRouter model may be several times dearer than.
 */
export function timeoutGuessUsd(model: string, usage: { in: number; out: number }): number {
  return billedCostUsd(usage, null, model);
}

/** What one reply cost in micro-USD for the turn cost cap: the recorded cost of a billed provider, else DeepSeek's or the Haiku list price. */
export function stepCostMicro(r: Pick<ChatStepResult, "usage" | "costUsd"> & { model?: string }): number {
  if (r.costUsd !== undefined) return Math.ceil(billedCostUsd(r.usage, r.costUsd, r.model) * 1e6);
  return r.model?.startsWith("deepseek/") ? deepseekMicroUsd(r.model, r.usage.in, r.usage.out) : microUsd("haiku", r.usage.in, r.usage.out);
}

export interface ChatStepOptions {
  messages: ChatMsg[];
  tools: ChatToolSpec[];
  /** The workspace the call is counted against. Without it nothing is counted (system use). */
  meter?: Meter;
  /** Epoch ms by which the call must be over. */
  deadlineAt: number;
  maxTokens?: number;
  /** False once customers' words are in the conversation: the free open models of the gateway are then left out. Default true. */
  allowFree?: boolean;
  /**
   * The conversation is in Sorani: with AI_KURDISH_CHAT=1 the Sorani order (Gemini first, see kurdishOrder) is used for this step.
   * Off until the gateway's Gemini has been seen to take tool calls (the probe {altTools:true, model} of /api/cron/ai-models).
   */
  kurdish?: boolean;
  /**
   * An OpenRouter model the user chose for this chat (its slug, "vendor/model"). Used first only when OPENROUTER_API_KEY is set, the
   * call has a meter and the workspace may pay for it (mayUseOpenrouter); any failure falls through to the ordinary providers.
   */
  model?: string;
  /** The workspace and the person's language, for the danger filter's audit row and its reply (the meter's workspace is the fallback). */
  tenantId?: string;
  lang?: Lang;
  /** For tests. */
  order?: string[];
  now?: () => number;
}

/** The providers for one step: the caller's order (tests), else the Sorani order for a Sorani chat when it is switched on, else AI_ORDER. */
export function chatOrderFor(opts: Pick<ChatStepOptions, "order" | "kurdish">): string[] {
  if (opts.order) return opts.order;
  return opts.kurdish && process.env.AI_KURDISH_CHAT?.trim() === "1" && process.env.AI_KURDISH_ORDER?.trim() !== "off" ? kurdishOrder() : mainOrder();
}

/**
 * One model call. The allowance is checked first (chat uses the optional share of it, keeping the rest for buyers' messages, and goes on
 * past it only when the top-up balance pays);
 * each provider gets one try; a provider that refuses the history with tool calls in it gets one more try with the history written
 * out as text. Throws AllowanceExhausted or AiUnavailable.
 */
export async function chatStep(opts: ChatStepOptions): Promise<ChatStepResult> {
  // The one danger filter: before any provider, allowance or counter is touched. This turn's words of the person are refused with a
  // short neutral sentence (no model is called, nothing is counted); older words and what the tools returned (a buyer's message)
  // are only held back from the provider.
  try {
    opts = { ...opts, messages: await screenChatMessages(opts.messages, { tenantId: opts.tenantId ?? opts.meter?.scope, lang: opts.lang }) };
  } catch (e) {
    if (e instanceof ScreenBlocked) return { text: e.reply, toolCalls: [], model: "screen", usage: { in: 0, out: 0 }, finish: "screen" };
    throw e;
  }
  const now = opts.now ?? Date.now;
  // Every chat call is an optional one: past the optional share the top-up balance (the welcome gift too) pays for it.
  const meter = opts.meter && { ...opts.meter, essential: false };
  // An OpenRouter call is always metered from its reply, so one without a meter, or from a workspace that may not pay, is not made.
  const orModel = opts.model && opts.meter && openrouterConfigured() && (await mayUseOpenrouter(opts.meter.scope)) ? opts.model : undefined;
  const targets = chatTargets(chatOrderFor(opts), opts.allowFree ?? true, { model: orModel, scope: opts.meter?.scope });
  if (!targets.length) throw new AiUnavailable("no AI provider is configured");
  if (meter) {
    const allowed = await chooseTier(meter, "haiku").catch((): "haiku" => "haiku");
    if (!allowed) throw new AllowanceExhausted();
  }
  // A billed provider is booked at the cost it reported; when it did not, at that model's catalog list price (Opus when it is not listed), never at 0.
  const spend = async (t: Target, usage: { in: number; out: number }, billed?: { costUsd?: number | null }) => {
    if (!meter) return;
    try {
      if (billed) await recordCostUsd(meter, billedCostUsd(usage, billed.costUsd, t.model), { openrouter: true });
      else if (t.key === "deepseek") await recordSpend(meter, "haiku", usage.in, usage.out, t.model);
      else await recordSpend(meter, "haiku", usage.in, usage.out);
    } catch {
      /* the answer is kept; the month's count is one call short */
    }
  };
  const errors: string[] = [];
  for (const t of targets) {
    if (stepCooling(t.key, now())) continue;
    for (const flat of hasToolTraffic(opts.messages) ? [false, true] : [false]) {
      const timeout = Math.min(STEP_TIMEOUT_MS, opts.deadlineAt - now() - 500);
      if (timeout < MIN_TRY_MS) break;
      // A try cut short by the turn's own deadline says nothing about the provider: it is not left alone afterwards.
      const cutByDeadline = timeout < STEP_TIMEOUT_MS;
      try {
        const r = await request(t, flat ? flattenToolHistory(opts.messages) : opts.messages, opts.tools, opts.maxTokens ?? MAX_TOKENS, timeout);
        await spend(t, r.usage, t.billed ? r : undefined);
        return r;
      } catch (e) {
        if (e instanceof EmptyChatReply) {
          if (!e.unbilled) await spend(t, e.usage, t.billed ? e : undefined); // paid for all the same
          errors.push(`${t.key}: empty reply`);
          break;
        }
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
          // A call that timed out may still have been generated and billed: a cautious guess is counted.
          const guess = { in: messagesTokens(opts.messages) + toolTokens(opts.tools), out: 800 };
          await spend(t, guess, t.billed ? { costUsd: timeoutGuessUsd(t.model, guess) } : undefined);
          errors.push(`${t.key}: timeout`);
          if (!cutByDeadline) coolStep(t.key, now());
          break;
        }
        const status = /^HTTP (\d{3})/.exec(e instanceof Error ? e.message : "")?.[1];
        errors.push(`${t.key}: ${status ? `HTTP ${status}` : "failed"}`);
        // The provider may refuse another provider's tool calls in the history: try once more with them written out as text.
        if (status === "400" && !flat && hasToolTraffic(opts.messages)) continue;
        if (status !== "400") coolStep(t.key, now());
        break;
      }
    }
  }
  console.error("[chat] no provider answered:", errors.join(" | ") || "none tried");
  throw new AiUnavailable(errors.join("; ") || "the AI did not answer");
}
