// One model call for the product research, through OpenRouter: optionally with pictures, optionally with OpenRouter's web search plugin.
// This is the ONLY place the research talks to the network model, so the search provider is easy to swap (change WEB_PLUGIN, or this
// function). It does not charge anybody: it returns what the call cost and the caller books it against the workspace (research.ts).
//
// Web search (OpenRouter docs, features/web-search): body field `plugins: [{ id: "web", max_results: 5 }]`. The reply's
// choices[0].message.annotations carry the pages the answer used, `{ type: "url_citation", url_citation: { url, title, content } }`.
// The search is paid on top of the tokens; OpenRouter puts both in usage.cost when usage accounting is on (openrouterExtra).

import { partsText } from "@/lib/ai/kurdgg";
import { screenOrThrow } from "@/lib/ai/screen";
import { estimateTokens } from "@/lib/ai/models";
import { openrouterExtra, openrouterHeaders, OPENROUTER_URL, readCostUsd } from "@/lib/ai/openrouter";

/** OpenRouter's web plugin: five results is what the owner's brief asked for. */
export const WEB_RESULTS = 5;
export const WEB_PLUGIN = { id: "web", max_results: WEB_RESULTS } as const;
/** What a web search is counted at when the reply carries no cost of its own (Exa: about 0.007 USD a request, a little more with results). */
export const WEB_FALLBACK_USD = 0.01;

export interface ResearchCall {
  model: string;
  system: string;
  user: string;
  /** JPEG data URLs (imageDataUrl). */
  images?: string[];
  /** Search the web first (the user text is what is searched for). */
  web?: boolean;
  maxTokens: number;
  timeoutMs: number;
  /** The workspace id: only its hash is sent, as `user`. */
  scope: string;
}

export interface Citation {
  url: string;
  title: string;
}

export interface ResearchReply {
  text: string;
  usage: { in: number; out: number };
  /** The reply's own cost in USD (tokens and search together), or null when it did not state one. */
  costUsd: number | null;
  citations: Citation[];
  /** The model that answered. */
  model: string;
}

/**
 * The call failed (HTTP error, timeout, unreadable body). The message never quotes the provider's free text. `billed` is what to
 * book for a call that was paid for although it gave nothing (a time-out, an answer that could not be read); null for a refusal or
 * no connection, which cost nothing.
 */
export class ResearchCallError extends Error {
  constructor(message: string, readonly billed: Pick<ResearchReply, "costUsd" | "usage" | "model"> | null = null) {
    super(message);
    this.name = "ResearchCallError";
  }
}

const numOf = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

export async function callResearchModel(c: ResearchCall): Promise<ResearchReply> {
  // The danger filter every provider call passes (src/lib/ai/screen.ts): the owner's words and the post's text must clear it before anything is sent or charged.
  await screenOrThrow(c.user, { surface: "json", tenantId: c.scope });
  const images = c.images?.slice(0, 2) ?? [];
  const guess = { in: estimateTokens(c.system + c.user) + images.length * 800, out: 0 };
  // With no figure from the provider the cost is guessed as provider.ts does for a time-out: what was sent, and half the answer's room.
  const paid = (costUsd: number | null = null, usage: ResearchReply["usage"] = { in: guess.in, out: Math.ceil(c.maxTokens / 2) }) => ({ costUsd, usage, model: c.model });
  const slow = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
  let res: Response;
  try {
    res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: openrouterHeaders(),
      body: JSON.stringify({
        model: c.model,
        stream: false,
        max_tokens: c.maxTokens,
        messages: [
          { role: "system", content: c.system },
          { role: "user", content: images.length ? [{ type: "text", text: c.user }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))] : c.user },
        ],
        ...(c.web ? { plugins: [WEB_PLUGIN] } : {}),
        ...openrouterExtra(c.scope, c.model),
      }),
      signal: AbortSignal.timeout(c.timeoutMs),
    });
  } catch (e) {
    throw new ResearchCallError(slow(e) ? "the model took too long" : "the model could not be reached", slow(e) ? paid() : null);
  }
  let raw = "";
  try {
    raw = await res.text();
  } catch {
    // The answer had started and could not be taken in (the time limit counts for the body too).
    if (res.ok) throw new ResearchCallError("the reply was not readable", paid());
  }
  if (!res.ok) throw new ResearchCallError(`HTTP ${res.status}`);
  let body: {
    model?: string;
    choices?: { message?: { content?: unknown; annotations?: unknown } }[];
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
  };
  try {
    body = JSON.parse(raw);
  } catch {
    throw new ResearchCallError("the reply was not readable", paid());
  }
  const msg = body?.choices?.[0]?.message;
  const text = partsText(msg?.content);
  if (!text.trim()) {
    const counted = { in: numOf(body?.usage?.prompt_tokens) || guess.in, out: numOf(body?.usage?.completion_tokens) || Math.ceil(c.maxTokens / 2) };
    throw new ResearchCallError("empty reply", paid(readCostUsd(body?.usage?.cost), counted));
  }
  const citations: Citation[] = [];
  for (const a of Array.isArray(msg?.annotations) ? msg.annotations : []) {
    const uc = (a as { type?: unknown; url_citation?: { url?: unknown; title?: unknown } } | null)?.url_citation;
    if ((a as { type?: unknown } | null)?.type !== "url_citation" || typeof uc?.url !== "string") continue;
    citations.push({ url: uc.url, title: typeof uc.title === "string" ? uc.title : "" });
  }
  const usage = {
    in: numOf(body?.usage?.prompt_tokens) || guess.in,
    out: numOf(body?.usage?.completion_tokens) || estimateTokens(text),
  };
  return { text, usage, costUsd: readCostUsd(body?.usage?.cost), citations, model: typeof body?.model === "string" ? body.model : c.model };
}
