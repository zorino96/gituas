// Curated OpenRouter models a Gituas user may pick in the chat, besides the default chain (Anthropic Haiku,
// which stays the default and is NOT listed here). Ids are real OpenRouter slugs; modalities, tools and
// context were read from OpenRouter /models on 2026-12-03. Prices are rough list USD per million tokens and
// only a fallback: the real charge is the response usage.cost (see the metering task). A catalog pick goes through OpenRouter, so it is
// never gated by AI_OPUS_ENABLED (that switch is for the app's own Opus use through kurd.gg).
//
// minPlan: "FREE" = any workspace that has top-up credit or starter credit left; BASIC/PRO/MAX = needs that
// paid AI plan or better. A workspace with no paid plan and no credit only gets the default model.

import type { AiPlan } from "@/lib/shop/plans";

import { activeFrom } from "./overlay-state";

export type Modality = "text" | "image" | "file" | "video";
export type CostLevel = "low" | "mid" | "high";

export type CatalogModel = {
  id: string;
  label: string;
  inputs: readonly Modality[];
  supportsTools: boolean;
  maxContext: number;
  minPlan: AiPlan;
  /** A ":free" model: never offered for threads that carry customer text. */
  free: boolean;
  cost: CostLevel;
  /** Rough list price, USD per million tokens. */
  priceInUsd: number;
  priceOutUsd: number;
};

const M = 1_000_000;
const K = 1_000;

export const MODEL_CATALOG: readonly CatalogModel[] = [
  // Cheap and fast
  { id: "qwen/qwen3.7-flash", label: "Qwen 3.7 Flash", inputs: ["text", "image", "video"], supportsTools: true, maxContext: M, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.03, priceOutUsd: 0.13 },
  { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", inputs: ["text", "image"], supportsTools: true, maxContext: 1048 * K, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.12, priceOutUsd: 0.48 },
  { id: "deepseek/deepseek-v4-flash", label: "DeepSeek V4 Flash", inputs: ["text"], supportsTools: true, maxContext: 1048 * K, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.09, priceOutUsd: 0.18 },
  { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", inputs: ["text", "image", "file", "video"], supportsTools: true, maxContext: 1048 * K, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.1, priceOutUsd: 0.4 },
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna", inputs: ["text", "image", "file"], supportsTools: true, maxContext: 1050 * K, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.1, priceOutUsd: 0.5 },
  // Good-value open and mid models
  { id: "meta-llama/llama-4-maverick", label: "Llama 4 Maverick", inputs: ["text", "image"], supportsTools: true, maxContext: 524 * K, minPlan: "BASIC", free: false, cost: "low", priceInUsd: 0.35, priceOutUsd: 1 },
  { id: "deepseek/deepseek-v4-pro", label: "DeepSeek V4 Pro", inputs: ["text"], supportsTools: true, maxContext: 1048 * K, minPlan: "BASIC", free: false, cost: "mid", priceInUsd: 0.68, priceOutUsd: 1.54 },
  { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash", inputs: ["text", "image", "file", "video"], supportsTools: true, maxContext: 1048 * K, minPlan: "BASIC", free: false, cost: "mid", priceInUsd: 0.83, priceOutUsd: 4.13 },
  // Strong reasoning
  { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5", inputs: ["text", "image", "file"], supportsTools: true, maxContext: M, minPlan: "PRO", free: false, cost: "high", priceInUsd: 2, priceOutUsd: 10 },
  { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol", inputs: ["text", "image", "file"], supportsTools: true, maxContext: 1050 * K, minPlan: "PRO", free: false, cost: "high", priceInUsd: 2, priceOutUsd: 10 },
  { id: "google/gemini-4-neon", label: "Gemini 4 Neon", inputs: ["text", "image", "file", "video"], supportsTools: true, maxContext: 1048 * K, minPlan: "PRO", free: false, cost: "high", priceInUsd: 3, priceOutUsd: 15 },
  { id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5", inputs: ["text", "image", "file"], supportsTools: true, maxContext: M, minPlan: "MAX", free: false, cost: "high", priceInUsd: 4, priceOutUsd: 20 },
  { id: "anthropic/claude-fable-5.2", label: "Claude Fable 5.2", inputs: ["text", "image", "file"], supportsTools: true, maxContext: M, minPlan: "MAX", free: false, cost: "high", priceInUsd: 8, priceOutUsd: 40 },
  { id: "openai/gpt-6.2-astra", label: "GPT-6.2 Astra", inputs: ["text", "image", "file"], supportsTools: true, maxContext: M, minPlan: "MAX", free: false, cost: "high", priceInUsd: 8, priceOutUsd: 40 },
];

/**
 * The catalog the app runs on: MODEL_CATALOG with the "Newest and best" overlay on top (re-priced entries, models the 14-day job
 * added). Synchronous and cheap; without an overlay it is MODEL_CATALOG itself. MODEL_CATALOG stays the static, reviewed list.
 */
export const activeCatalog = (): readonly CatalogModel[] => activeFrom(MODEL_CATALOG);

const PLAN_RANK: Record<AiPlan, number> = { FREE: 0, BASIC: 1, PRO: 2, MAX: 3 };

export function catalogModel(id: string | null | undefined): CatalogModel | null {
  return (id && activeCatalog().find((m) => m.id === id)) || null;
}

export function acceptsModality(id: string, modality: Modality): boolean {
  return !!catalogModel(id)?.inputs.includes(modality);
}

export type ModelAccess = {
  /** The paid AI plan now in force, or null/FREE when none. */
  plan: AiPlan | null;
  /** Starter or top-up credit left (more than zero). */
  hasCredit: boolean;
  /** The thread carries customer text: ":free" models are never offered. */
  customerText?: boolean;
  /** The workspace's Free trial (ML-4) is running: the cheapest FREE-tier models are open to it, nothing above. */
  trial?: boolean;
};

/** Whether a workspace may use this catalog model. FREE models need credit or any paid plan; others need the plan rank. */
export function modelAllowed(m: CatalogModel, a: ModelAccess): boolean {
  if (!m.supportsTools) return false;
  if (m.free && a.customerText) return false;
  const paid = a.plan && a.plan !== "FREE" ? PLAN_RANK[a.plan] : 0;
  if (m.minPlan === "FREE") return paid > 0 || a.hasCredit || a.trial === true;
  return paid >= PLAN_RANK[m.minPlan];
}

/** A paid plan that opens a model (what a locked picker entry names). */
export type NeededPlan = Exclude<AiPlan, "FREE">;

/** Whether the picker may show this model at all: it takes tools, and a free one is not offered for customer text. */
function listable(m: CatalogModel, a: ModelAccess): boolean {
  return m.supportsTools && !(m.free && a.customerText);
}

/**
 * Every model the picker lists, the ones this workspace may use and the ones it may not (those name the lowest paid plan that opens
 * them, so the screen can say what to upgrade to). A cheap model that needs only credit names Basic, the lowest paid plan.
 */
export function pickerEntries(a: ModelAccess): { model: CatalogModel; allowed: boolean; needs: NeededPlan }[] {
  return activeCatalog().filter((m) => listable(m, a)).map((m) => ({ model: m, allowed: modelAllowed(m, a), needs: m.minPlan === "FREE" ? "BASIC" : m.minPlan }));
}

/** The models the picker lists for this workspace (tool-capable and allowed). */
export function pickerModels(a: ModelAccess): CatalogModel[] {
  return activeCatalog().filter((m) => modelAllowed(m, a));
}

/** A requested id when it is in the catalog and allowed, else null (caller falls back to the default chain). */
export function resolveCatalogModel(id: string | null | undefined, a: ModelAccess): string | null {
  const m = catalogModel(id);
  return m && modelAllowed(m, a) ? m.id : null;
}
