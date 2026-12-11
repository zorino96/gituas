// OpenRouter's public model list (GET /api/v1/models), read into a small shape and filtered to the models the job may ever suggest.
// Everything here is pure except fetchOpenRouterModels (one GET, 20 s limit). A reply that does not look like the real list is an error,
// never an empty list: the caller then changes nothing.

import type { Modality } from "../catalog";

import { isUnstableId, parseId } from "./family";

export const MODELS_URL = "https://openrouter.ai/api/v1/models";

/** Providers whose models may be suggested at all. Anything else (a re-seller, a fine-tune, an unknown lab) is ignored. */
export const TRUSTED_PROVIDERS: readonly string[] = [
  "anthropic", "openai", "google", "deepseek", "qwen", "x-ai", "mistralai", "meta-llama", "moonshotai", "z-ai", "amazon", "cohere", "minimax", "nvidia", "microsoft", "ai21", "perplexity", "baidu", "tencent", "bytedance-seed", "xiaomi", "stepfun",
];

/** A model that expires within this many days is not suggested. */
export const EXPIRY_GUARD_DAYS = 30;
/** Shorter than this is too little context for a chat (the text roles). */
export const MIN_CONTEXT = 128_000;
export const MIN_STRONG_CONTEXT = 200_000;

export interface OrModel {
  id: string;
  name: string;
  /** Unix seconds. */
  created: number;
  context: number;
  inputs: string[];
  outputs: string[];
  /** USD per million tokens. */
  priceIn: number;
  priceOut: number;
  /** pricing.image: USD per picture READ (an input picture), never what a generated picture costs (0 = none). */
  priceImage: number;
  /** pricing.image_output: USD per million image OUTPUT tokens, what a generated picture is billed on (0/absent = none). */
  priceImageOut?: number;
  /** USD per request as OpenRouter lists it (0 = none). */
  priceRequest: number;
  tools: boolean;
  json: boolean;
  /** ISO date or null. */
  expires: string | null;
}

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase()) : []);

/** One entry of the list, or null when it has no id or no recognisable shape. */
export function normalizeModel(raw: unknown): OrModel | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length > 120 || !/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i.test(r.id)) return null; // odd characters in an id never get further
  const arch = (r.architecture ?? {}) as Record<string, unknown>;
  const pricing = (r.pricing ?? {}) as Record<string, unknown>;
  const params = strs(r.supported_parameters);
  const top = (r.top_provider ?? {}) as Record<string, unknown>;
  const ctx = num(r.context_length) || num(top.context_length);
  return {
    id: r.id,
    name: typeof r.name === "string" ? r.name.replace(/[\x00-\x1f\x7f<>`]/g, " ").trim().slice(0, 80) || r.id : r.id,
    created: num(r.created),
    context: ctx,
    inputs: strs(arch.input_modalities),
    outputs: strs(arch.output_modalities),
    priceIn: num(pricing.prompt) * 1e6,
    priceOut: num(pricing.completion) * 1e6,
    priceImage: num(pricing.image),
    priceImageOut: num(pricing.image_output) * 1e6,
    priceRequest: num(pricing.request),
    tools: params.includes("tools"),
    json: params.includes("response_format") || params.includes("structured_outputs"),
    expires: typeof r.expiration_date === "string" && r.expiration_date ? r.expiration_date : null,
  };
}

/** The whole list, or an error: not an array, fewer than 30 entries, or too few that parse = an odd reply, change nothing. */
export function parseModelList(body: unknown): OrModel[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length < 30) throw new Error("odd model list");
  const out = data.map(normalizeModel).filter((m): m is OrModel => !!m);
  if (out.length < 30 || out.length < data.length * 0.8) throw new Error("odd model list");
  return out;
}

export async function fetchOpenRouterModels(fetcher: typeof fetch = fetch): Promise<OrModel[]> {
  const res = await fetcher(MODELS_URL, { headers: { "HTTP-Referer": "https://gituas.com", "X-Title": "Gituas", Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`models ${res.status}`);
  return parseModelList(await res.json());
}

// ---------------------------------------------------------------------------------------------------------------------
// Filters

export const providerOf = (id: string): string => id.slice(0, id.indexOf("/")).toLowerCase();

/** The list price a chat is judged on: input-heavy (3 parts input, 1 part output), USD per million tokens. */
export const blendedPrice = (m: { priceIn: number; priceOut: number }): number => (3 * m.priceIn + m.priceOut) / 4;

/**
 * What one picture costs, estimated: about 300 prompt tokens plus 1,300 output tokens, the output billed at OpenRouter's
 * image_output price (USD per M image tokens) when listed, else at the completion price. pricing.image is NOT used: it is the price of
 * a picture sent IN (0.000002 for a model whose pictures cost 4 cents), so reading it made the dearest makers look free.
 */
export function pictureCostUsd(m: Pick<OrModel, "priceIn" | "priceOut"> & { priceImageOut?: number }): number {
  const out = m.priceImageOut && m.priceImageOut > 0 ? m.priceImageOut : m.priceOut;
  return (300 * m.priceIn + 1300 * out) / 1e6;
}

const hasPrice = (m: OrModel): boolean => m.priceIn > 0 || m.priceOut > 0 || m.priceImage > 0 || m.priceRequest > 0;

/** The basic gate for any suggestion: a trusted provider, a stable named model, never ":free", priced, not about to expire. */
export function eligible(m: OrModel, now = Date.now()): boolean {
  if (!TRUSTED_PROVIDERS.includes(providerOf(m.id))) return false;
  if (m.id.includes(":")) return false; // ":free", ":thinking", ":nitro", ... variants
  if (isUnstableId(m.id)) return false;
  if (!hasPrice(m)) return false;
  if (m.expires) {
    const t = Date.parse(m.expires);
    if (Number.isNaN(t) || t - now < EXPIRY_GUARD_DAYS * 86_400_000) return false;
  }
  return true;
}

const catalogInputs = (m: OrModel): Modality[] => (["text", "image", "file", "video"] as const).filter((x) => m.inputs.includes(x));

export const textOut = (m: OrModel): boolean => m.outputs.length === 0 || m.outputs.includes("text");
/** The text roles: tools, big context, text in and text out, a price on tokens. */
export const chatCapable = (m: OrModel, minContext = MIN_CONTEXT): boolean => eligible(m) && m.tools && m.context >= minContext && m.inputs.includes("text") && textOut(m) && m.priceIn > 0 && m.priceOut > 0;
export const visionCapable = (m: OrModel): boolean => chatCapable(m) && m.inputs.includes("image");
/** The video writer: tools or a JSON mode. */
export const videoWriterCapable = (m: OrModel): boolean => eligible(m) && (m.tools || m.json) && m.context >= MIN_CONTEXT && m.inputs.includes("text") && textOut(m) && m.priceIn > 0 && m.priceOut > 0;
export const pictureCapable = (m: OrModel): boolean => eligible(m) && m.outputs.includes("image") && m.inputs.includes("text");
/** Video generators are only reported. */
export const videoGenerator = (m: OrModel): boolean => eligible(m) && m.outputs.includes("video");

export { catalogInputs, parseId };
