// The model a person chose in the chat picker (an OpenRouter catalog model), used as the FIRST try of a JSON call (the AI-video writers:
// script, director, strategist). Same endpoint, same catalog and the same real-cost metering as the chat's own use of that model
// (chat.ts: usage.cost, else the catalog list price, never 0). Any failure goes back to completeJson's own order (provider.ts).
import { acceptsModality, catalogModel } from "./catalog";
import { describeEmpty, extractJson, finishReason, MIN_MAX_TOKENS, partsText, replyUsage, sseContent } from "./kurdgg";
import { estimateTokens } from "./models";
import { openrouterExtra, openrouterHeaders, OPENROUTER_URL, readCostUsd } from "./openrouter";
import type { JsonCall, JsonResult } from "./provider";

/** The cooling key of a chosen model: the same one the chat uses, so a model that is down is left alone by both. */
export const chosenKey = (model: string): string => `or:${model}`;

/** Whether a call may go to the chosen model: it is in the catalog and, when the call carries pictures, it can look at them. */
export function chosenAllows(call: Pick<JsonCall, "images">, model: string | undefined): model is string {
  if (!model || !catalogModel(model)) return false;
  return !call.images?.length || acceptsModality(model, "image");
}

export class ChosenReplyError extends Error {
  constructor(
    message: string,
    public readonly usage: { in: number; out: number },
    public readonly costUsd: number | null,
    public readonly truncated = false,
  ) {
    super(message);
    this.name = "ChosenReplyError";
  }
}

/** usage.cost (USD) of a whole reply, plain JSON or a stream. */
function costOfRaw(raw: string): number | null {
  const read = (u: unknown) => readCostUsd((u as { cost?: unknown } | null | undefined)?.cost);
  if (!raw.trimStart().startsWith("data:") && !raw.trimStart().startsWith(":")) {
    try {
      return read((JSON.parse(raw) as { usage?: unknown }).usage);
    } catch {
      return null;
    }
  }
  let found: number | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    try {
      found = read((JSON.parse(t.slice(5).trim()) as { usage?: unknown }).usage) ?? found;
    } catch {
      /* not a chunk */
    }
  }
  return found;
}

/** One JSON completion through OpenRouter with the chosen model. Returns the reply's own cost (USD) when it stated one. */
export async function chosenJson(call: JsonCall, timeoutMs: number, model: string, scope: string | undefined): Promise<JsonResult & { costUsd: number | null }> {
  const systemText = `${call.system}\n\nReply with one JSON object only.`;
  const images = call.images?.slice(0, 6) ?? [];
  const guess = { in: estimateTokens(systemText + call.user) + images.length * 800, out: 0 };
  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: openrouterHeaders(),
    body: JSON.stringify({
      model,
      stream: false,
      max_tokens: Math.max(call.maxTokens ?? 2000, MIN_MAX_TOKENS),
      messages: [
        { role: "system", content: systemText },
        { role: "user", content: images.length ? [{ type: "text", text: call.user }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))] : call.user },
      ],
      ...openrouterExtra(scope, model),
    }),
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
  const costUsd = costOfRaw(raw);
  let content: string;
  let replyModel: string | null;
  try {
    if (raw.trimStart().startsWith("data:") || raw.trimStart().startsWith(":")) {
      ({ content, model: replyModel } = sseContent(raw));
    } else {
      const body = JSON.parse(raw) as { model?: string; choices?: { message?: { content?: unknown } }[] };
      content = partsText(body?.choices?.[0]?.message?.content);
      replyModel = body?.model ?? null;
    }
  } catch {
    throw new ChosenReplyError("the reply was not readable", guess, costUsd);
  }
  const usage = replyUsage(raw) ?? { ...guess, out: estimateTokens(content) };
  const cut = finishReason(raw) === "length" || finishReason(raw) === "max_tokens";
  if (!content.trim()) {
    console.error("[chosen] empty reply:", model, describeEmpty(raw));
    throw new ChosenReplyError("empty reply", usage, costUsd, cut);
  }
  let data: unknown;
  try {
    data = extractJson(content);
  } catch {
    throw new ChosenReplyError("the reply was not JSON", usage, costUsd, cut);
  }
  return { data, model: `or/${replyModel ?? model}`, usage, costUsd };
}
